"""SYNTHETIC verification events: normal traffic of N verifiers plus labelled anomaly episodes.

The single source of synthetic data from dataset v1 on (Decision 073; the Node generator
backend/src/analytics/synthetic.ts is superseded). Deterministic: one numpy PCG64 generator seeded
from the config, organisations, days and sessions always visited in the same order, so the same
config gives the same rows. Every value is made up (syn-<profile>-NN organisations, hex session ids,
hint and credential ids from the generator); nothing comes from the backend's database.

Each session is written as the backend's lifecycle writes it (verification-session-lifecycle.ts):
the same event types, the same fields per type (a result_viewed carries no wallet fields or
timings), the outcome per type, request fetch counts, wallet header -> device_platform /
device_unrecognised, network hints from daily pools. A presentation whose first two checks failed is
not identified (no credential_type, no credential counts), like presentation-verification.ts.

Normal traffic: per verifier profile a Poisson number of sessions a day (weekday / Saturday / Sunday
/ Poya factors), Colombo working hours with a lunch dip and a few in the shoulders, template mix,
lognormal holder response times, small decline / expiry / cancel / crypto-failure rates,
android-heavy devices on released versions, a holder retrying after a failure (same credential:
normal credential counts of 2 with one verifier).

Anomalies (anomaly_type, episode_id; every row of an episode is labelled): burst_sessions,
odd_hour_activity, credential_multi_verifier, repeated_failures, unrecognised_device and,
optionally, fetch_limit_abuse and stale_status_spike. Their feature signatures:
docs/ai/dataset-v1.md §4. They are placed in the validation and test periods (and, with
train_contamination, a share in train).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import numpy as np
import pandas as pd

from pipeline.common import (
    ALL_SCENARIOS,
    DAY_MS,
    EVENT_COLUMNS,
    HOUR_MS,
    OUTCOME_OF,
    STATUS_OF_CODE,
    UNIDENTIFIED_CODES,
    colombo_offset,
    from_ms,
    period_start,
    to_ms,
)
from pipeline.features_context import credential_counts


@dataclass(frozen=True)
class Org:
    id: str
    profile: str
    daily_sessions: float
    templates: tuple[tuple[str, int, float], ...]  # (template id, version, weight)
    reject_rate: float


@dataclass
class Wallet:
    platform: str  # android | ios | unknown
    version: str | None
    unrecognised: bool
    hint: str | None


@dataclass
class Force:
    """What an anomaly fixes about a session; None = the normal draw."""

    result: str | None = None  # verified | rejected | unfetched
    codes: tuple[str, ...] | None = None
    status: tuple[str, int] | None = None
    wallet: Wallet | None = None
    fetches: int | None = None
    credential: str | None = None
    template: tuple[str, int] | None = None
    no_retry: bool = True


@dataclass
class Generator:
    config: dict[str, Any]
    rng: np.random.Generator = field(init=False)
    rows: list[dict[str, Any]] = field(default_factory=list)
    episodes: dict[str, list[str]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.rng = np.random.Generator(np.random.PCG64(int(self.config["seed"])))
        self.start_ms = to_ms(period_start(self.config))
        self.days = int(self.config["period"]["days"])
        self.session_cfg: dict[str, Any] = self.config["session"]
        self.ttl_ms = int(self.session_cfg["ttl_seconds"]) * 1000
        self.releases: dict[str, list[str]] = self.config["synthetic_wallet_releases"]
        self.orgs = self._organisations()
        self._hint_pools: dict[tuple[str, int], list[str]] = {}
        self._shared_pools: dict[int, list[str]] = {}

    # --- random helpers (all through self.rng: one stream, fixed order) ---------------------------

    def uniform(self, low: float, high: float) -> float:
        return float(self.rng.uniform(low, high))

    def chance(self, p: float) -> bool:
        return bool(self.rng.random() < p)

    def integer(self, low: int, high: int) -> int:
        """Inclusive."""
        return int(self.rng.integers(low, high + 1))

    def scaled(self, bounds: list[int]) -> int:
        intensity = float(self.config["anomalies"].get("intensity", 1.0))
        low, high = (max(1, round(b * intensity)) for b in bounds)
        return self.integer(low, max(low, high))

    def weighted(self, items: dict[str, float]) -> str:
        names = list(items)
        weights = np.array([float(items[n]) for n in names])
        return names[int(self.rng.choice(len(names), p=weights / weights.sum()))]

    def lognormal_ms(self, spec: dict[str, float]) -> int:
        return max(
            0, round(float(spec["median"]) * float(np.exp(spec["sigma"] * self.rng.normal())))
        )

    def hex(self, length: int) -> str:
        return self.rng.bytes((length + 1) // 2).hex()[:length]

    # --- the world
    # ---------------------------------------------------------------------------------

    def _organisations(self) -> list[Org]:
        orgs = []
        for profile, count in self.config["organisations"].items():
            spec = self.config["profiles"][profile]
            templates = []
            for key, weight in spec["templates"].items():
                template_id, version = key.split("@")
                templates.append((template_id, int(version), float(weight)))
            for n in range(int(count)):
                orgs.append(
                    Org(
                        id=f"syn-{profile}-{n + 1:02d}",
                        profile=profile,
                        daily_sessions=float(spec["daily_sessions"]) * self.uniform(0.75, 1.25),
                        templates=tuple(templates),
                        reject_rate=float(spec["reject_rate"]),
                    )
                )
        return orgs

    def colombo(self, day: int, hours: float) -> int:
        """UTC milliseconds of `hours` (fractional) on the Colombo clock of period day `day`."""
        return self.start_ms + day * DAY_MS + round(hours * HOUR_MS)

    def weekday(self, day: int) -> int:
        """0 = Sunday … 6 = Saturday, on the Colombo calendar."""
        local = from_ms(self.colombo(day, 12)) + colombo_offset(self.config)
        return (local.weekday() + 1) % 7

    def is_poya(self, day: int) -> bool:
        local = (from_ms(self.colombo(day, 12)) + colombo_offset(self.config)).date().isoformat()
        return any(str(p["date"]) == local for p in self.config.get("poya_days", []))

    def day_factor(self, day: int) -> float:
        factors = self.config["day_factors"]
        if self.is_poya(day):
            return float(factors["poya"])
        weekday = self.weekday(day)
        if weekday == 0:
            return float(factors["sunday"])
        if weekday == 6:
            return float(factors["saturday"])
        return float(factors["weekday"])

    @staticmethod
    def _hours(text: str) -> float:
        h, m = text.split(":")
        return int(h) + int(m) / 60

    def working_time(self) -> float:
        hours = self.config["working_hours"]
        if self.chance(float(hours["outside_hours_share"])):
            low, high = hours["shoulders"][self.integer(0, len(hours["shoulders"]) - 1)]
            return self.uniform(self._hours(low), self._hours(high))
        start, end = self._hours(hours["start"]), self._hours(hours["end"])
        lunch = hours["lunch"]
        while True:
            h = self.uniform(start, end)
            if self._hours(lunch["start"]) <= h < self._hours(lunch["end"]) and not self.chance(
                float(lunch["keep"])
            ):
                continue
            return h

    def hint(self, org: Org, at: int) -> str:
        """A holder's network for that day: the verifier's own pool or the shared carriers' pool."""
        day = at // DAY_MS
        net = self.config["network"]
        if self.chance(float(net["shared_share"])):
            if day not in self._shared_pools:  # made once per day (not setdefault: no RNG draws)
                self._shared_pools[day] = [self.hex(32) for _ in range(int(net["shared_pool"]))]
            pool = self._shared_pools[day]
        else:
            if (org.id, day) not in self._hint_pools:
                size = int(net["daily_pool_per_org"])
                self._hint_pools[(org.id, day)] = [self.hex(32) for _ in range(size)]
            pool = self._hint_pools[(org.id, day)]
        return pool[self.integer(0, len(pool) - 1)]

    def released_wallet(self, hint: str | None) -> Wallet:
        devices = self.config["devices"]
        platform = "android" if self.chance(float(devices["android"])) else "ios"
        version = self.weighted(devices["versions"])
        if version not in self.releases[platform]:  # a config error, not a draw
            raise ValueError("devices.versions must be released versions")
        return Wallet(platform, version, False, hint)

    def normal_wallet(self, hint: str | None) -> Wallet:
        devices = self.config["devices"]
        if self.chance(float(devices["unknown_platform"])):
            return Wallet("unknown", None, True, hint)
        wallet = self.released_wallet(hint)
        if self.chance(float(devices["unreleased_version"])):
            wallet.version = "9.0.0"
            wallet.unrecognised = True
        return wallet

    def credential_of(self, template_id: str) -> str:
        kind = self.config["templates"][template_id]["credential_kind"]
        pool = int(self.config["credential_pools"][kind])
        return f"{kind}-{self.integer(1, pool):06d}"

    # --- one session, as the backend writes it ----------------------------------------------------

    def emit(self, at: int, fields: dict[str, Any], label: tuple[str, str] | None) -> None:
        row: dict[str, Any] = dict.fromkeys(EVENT_COLUMNS)
        row["reason_codes"] = ()
        row.update(fields)
        row["_t"] = int(at)
        row["source"] = "synthetic"
        row["is_anomaly"] = label is not None
        row["anomaly_type"] = label[0] if label else None
        row["episode_id"] = label[1] if label else None
        row.setdefault("_credential", None)
        row.setdefault("_identified", False)
        row["seq"] = len(self.rows)
        self.rows.append(row)

    def session(
        self, org: Org, t0: int, label: tuple[str, str] | None, force: Force | None = None
    ) -> None:
        force = force or Force(no_retry=False)
        s = self.session_cfg
        if force.template:
            template_id, version = force.template
        else:
            names = {f"{t}@{v}": w for t, v, w in org.templates}
            template_id, raw_version = self.weighted(names).split("@")
            version = int(raw_version)
        base = {
            "org": org.id,
            "session": self.hex(24),
            "template_id": template_id,
            "template_version": version,
        }
        self.emit(t0, {**base, "event_type": "session_created", "request_fetch_count": 0}, label)
        if force.result is None and self.chance(float(s["cancel"])):
            self.emit(
                t0 + self.integer(30_000, 200_000),
                {
                    **base,
                    "event_type": "cancelled",
                    "outcome": "cancelled",
                    "request_fetch_count": 0,
                },
                label,
            )
            return
        if force.result == "unfetched" or (
            force.result is None and self.chance(float(s["unfetched"]))
        ):
            self.emit(
                t0 + self.ttl_ms,
                {**base, "event_type": "expired", "outcome": "expired", "request_fetch_count": 0},
                label,
            )
            return
        wallet = force.wallet or self.normal_wallet(self.hint(org, t0))
        device = {
            "device_platform": wallet.platform,
            "wallet_version": wallet.version,
            "device_unrecognised": wallet.unrecognised,
            "network_hint": wallet.hint,
        }
        fetch_after = min(self.lognormal_ms(s["fetch_after_create_ms"]), self.ttl_ms - 60_000)
        t1 = t0 + fetch_after
        fetches = force.fetches or (2 if self.chance(float(s["refetch"])) else 1)
        for n in range(1, fetches + 1):
            self.emit(
                t1 + (n - 1) * self.integer(5_000, 20_000),
                {
                    **base,
                    **device,
                    "event_type": "request_retrieved",
                    "request_fetch_count": n,
                    "fetch_after_create_ms": fetch_after,
                },
                label,
            )
        timing = {"request_fetch_count": fetches, "fetch_after_create_ms": fetch_after}
        credential = force.credential or self.credential_of(template_id)
        if force.result is None and self.chance(float(s["decline"])):
            self.emit(
                t1 + self.lognormal_ms({"median": 15000, "sigma": 0.6}),
                {
                    **base,
                    **device,
                    **timing,
                    "event_type": "declined",
                    "outcome": "declined",
                    "reason_codes": ("access_denied",),
                },
                label,
            )
            self._maybe_retry(org, t1, label, force, template_id, version, credential)
            return
        if force.result is None and self.chance(float(s["expire_after_fetch"])):
            self.emit(
                t0 + self.ttl_ms,
                {**base, **timing, "event_type": "expired", "outcome": "expired"},
                label,
            )
            return
        answer_after = min(
            self.lognormal_ms(s["response_after_fetch_ms"]), self.ttl_ms - fetch_after - 1_000
        )
        t2 = t1 + answer_after
        answered = {**base, **device, **timing, "response_after_fetch_ms": answer_after}
        self.emit(t2, {**answered, "event_type": "response_received"}, label)
        result = force.result or ("rejected" if self.chance(org.reject_rate) else "verified")
        codes: tuple[str, ...] = ()
        if result == "rejected":
            codes = force.codes or (self.weighted(self.config["rejections"]),)
            if force.codes is None and self.chance(float(self.config["second_code_share"])):
                second = self.weighted(self.config["rejections"])
                codes = tuple(dict.fromkeys((*codes, second)))
        identified = not any(code in UNIDENTIFIED_CODES for code in codes)
        unknown_issuer = any(c in ("unknown_issuer", "malformed_presentation") for c in codes)
        status_code = next((c for c in codes if c in STATUS_OF_CODE), None)
        if force.status:
            status: tuple[str | None, int | None] = force.status
        elif unknown_issuer:
            status = (None, None)
        elif status_code == "status_unavailable":
            status = ("unavailable", None)
        elif status_code:
            status = (
                STATUS_OF_CODE[status_code],
                self.integer(301, 900) if status_code == "status_stale" else 0,
            )
        else:
            status = ("active", int(s["status_age_seconds_live"]))
        vct = self.config["templates"][template_id]["vct"]
        final = {
            **answered,
            "credential_type": vct if identified else None,
            "reason_codes": codes,
            "status_result": status[0],
            "status_age_seconds": status[1],
            "verification_duration_ms": max(1, self.lognormal_ms(s["verification_duration_ms"])),
        }
        t3 = t2 + self.integer(3, 15)
        self.emit(
            t3,
            {
                **final,
                "event_type": result,
                "outcome": OUTCOME_OF[result],
                "_credential": credential,
                "_identified": identified,
            },
            label,
        )
        if self.chance(float(s["result_view"])):
            self.emit(
                t3 + self.lognormal_ms(s["result_view_after_ms"]),
                {
                    **base,
                    "event_type": "result_viewed",
                    "outcome": OUTCOME_OF[result],
                    "credential_type": final["credential_type"],
                    "reason_codes": codes,
                    "status_result": status[0],
                    "status_age_seconds": status[1],
                },
                label,
            )
        if result == "rejected":
            self._maybe_retry(org, t3, label, force, template_id, version, credential)

    def _maybe_retry(
        self,
        org: Org,
        after: int,
        label: tuple[str, str] | None,
        force: Force,
        template_id: str,
        version: int,
        credential: str,
    ) -> None:
        s = self.session_cfg
        if force.no_retry or label is not None or not self.chance(float(s["retry_after_failure"])):
            return
        low, high = s["retry_delay_minutes"]
        delay = round(self.uniform(float(low), float(high)) * 60_000)
        self.session(
            org,
            after + delay,
            None,
            Force(credential=credential, template=(template_id, version), no_retry=True),
        )

    # --- normal traffic
    # -----------------------------------------------------------------------------

    def normal_traffic(self) -> None:
        for day in range(self.days):
            factor = self.day_factor(day)
            for org in self.orgs:
                count = int(self.rng.poisson(org.daily_sessions * factor))
                for _ in range(count):
                    self.session(org, self.colombo(day, self.working_time()), None)

    # --- anomalies
    # ---------------------------------------------------------------------------------

    def split_days(self) -> tuple[list[int], list[int], list[int]]:
        shares = self.config["splits"]
        train_end = round(self.days * float(shares["train"]))
        val_end = train_end + round(self.days * float(shares["validation"]))
        days = list(range(self.days))
        return days[:train_end], days[train_end:val_end], days[val_end:]

    def episode_days(self, episodes: int) -> list[int]:
        """Days for a scenario's episodes: alternately validation and test (both always get one when
        there are two or more), plus train_contamination's share in train."""
        train, validation, test = self.split_days()
        contamination = float(self.config["splits"].get("train_contamination", 0.0))
        in_train = round(episodes * contamination)
        chosen = [train[self.integer(0, len(train) - 1)] for _ in range(in_train)]
        for n in range(episodes - in_train):
            pool = validation if n % 2 == 0 else test
            chosen.append(pool[self.integer(0, len(pool) - 1)])
        return chosen

    def working_day_time(self, day: int) -> int:
        start = self._hours(self.config["working_hours"]["start"])
        end = self._hours(self.config["working_hours"]["end"])
        return self.colombo(day, self.uniform(start, end - 1.0))

    def anomalies(self) -> None:
        cfg = self.config["anomalies"]
        plan: list[tuple[str, dict[str, Any]]] = [
            (name, spec) for name, spec in cfg["scenarios"].items()
        ] + [(name, spec) for name, spec in cfg.get("extras", {}).items() if spec.get("enabled")]
        for name, spec in plan:
            if name not in ALL_SCENARIOS:
                raise ValueError(f"unknown anomaly scenario {name}")
            self.episodes[name] = []
            for n, day in enumerate(self.episode_days(int(spec["episodes"]))):
                episode = f"ep-{name}-{n + 1:03d}"
                self.episodes[name].append(episode)
                getattr(self, f"_episode_{name}")(spec, day, (name, episode))

    def _pick_org(self, profiles: tuple[str, ...] | None = None) -> Org:
        orgs = [o for o in self.orgs if profiles is None or o.profile in profiles]
        return orgs[self.integer(0, len(orgs) - 1)]

    def _episode_burst_sessions(
        self, spec: dict[str, Any], day: int, label: tuple[str, str]
    ) -> None:
        org = self._pick_org()
        at = self.working_day_time(day)
        for _ in range(self.scaled(spec["sessions"])):
            result = "unfetched" if self.chance(float(spec["unfetched_share"])) else "verified"
            self.session(
                org,
                at + self.integer(0, int(spec["window_minutes"]) * 60_000),
                label,
                Force(result=result),
            )

    def _episode_odd_hour_activity(
        self, spec: dict[str, Any], day: int, label: tuple[str, str]
    ) -> None:
        org = self._pick_org()
        low, high = spec["colombo_hours"]
        for _ in range(self.scaled(spec["sessions"])):
            self.session(
                org, self.colombo(day, self.uniform(float(low), float(high))), label, Force()
            )

    def _episode_credential_multi_verifier(
        self, spec: dict[str, Any], day: int, label: tuple[str, str]
    ) -> None:
        # one (or two) credentials shown at several verifiers within a short window: a shared or
        # stolen credential, or one holder's credential replayed across organisations
        at = self.working_day_time(day)
        window = self.integer(*spec["window_minutes"]) * 60_000
        for _ in range(self.integer(*spec["credentials"])):
            template = (
                ("kyc-verification", 2) if self.chance(0.5) else ("employment-verification", 1)
            )
            kind = self.config["templates"][template[0]]["credential_kind"]
            candidates = [o for o in self.orgs if self._accepts(o, template[0])] or self.orgs
            credential = f"{kind}-x{self.hex(8)}"
            verifiers = min(self.scaled(spec["verifiers"]), len(candidates))
            order = self.rng.permutation(len(candidates))[:verifiers]
            times = sorted(self.integer(0, window) for _ in range(verifiers))
            for k, offset in zip(order, times, strict=True):
                self.session(
                    candidates[int(k)],
                    at + offset,
                    label,
                    Force(result="verified", credential=credential, template=template),
                )

    @staticmethod
    def _accepts(org: Org, template_id: str) -> bool:
        return any(t == template_id for t, _, _ in org.templates)

    def _episode_repeated_failures(
        self, spec: dict[str, Any], day: int, label: tuple[str, str]
    ) -> None:
        # forged or replayed presentations: cryptographic failures piling up at one verifier
        org = self._pick_org()
        at = self.working_day_time(day)
        one_hint = self.hex(32) if self.chance(float(spec["one_network_share"])) else None
        codes = list(spec["codes"])
        for _ in range(self.scaled(spec["sessions"])):
            code = codes[self.integer(0, len(codes) - 1)]
            wallet = self.released_wallet(one_hint or self.hint(org, at))
            self.session(
                org,
                at + self.integer(0, int(spec["window_minutes"]) * 60_000),
                label,
                Force(result="rejected", codes=(code,), wallet=wallet),
            )

    def _episode_unrecognised_device(
        self, spec: dict[str, Any], day: int, label: tuple[str, str]
    ) -> None:
        # clients that are not a released UniVault wallet: no header, an unknown platform, or a
        # version that was never released (a modified or scripted client)
        org = self._pick_org()
        at = self.working_day_time(day)
        for _ in range(self.scaled(spec["sessions"])):
            kind = self.weighted(spec["kinds"])
            hint = self.hint(org, at)
            if kind == "unreleased_version":
                platform = "android" if self.chance(0.7) else "ios"
                wallet = Wallet(
                    platform, f"{self.integer(3, 9)}.{self.integer(0, 9)}.0", True, hint
                )
            else:  # missing_header and unknown_platform: both parse to unknown
                wallet = Wallet("unknown", None, True, hint)
            result = "verified" if self.chance(0.6) else "rejected"
            self.session(
                org,
                at + self.integer(0, int(spec["window_minutes"]) * 60_000),
                label,
                Force(
                    result=result,
                    codes=("invalid_key_binding_signature",) if result == "rejected" else None,
                    wallet=wallet,
                ),
            )

    def _episode_fetch_limit_abuse(
        self, spec: dict[str, Any], day: int, label: tuple[str, str]
    ) -> None:
        org = self._pick_org()
        at = self.working_day_time(day)
        hint = self.hex(32)
        before = len(self.rows)
        self.session(
            org, at, label, Force(result="verified", fetches=3, wallet=self.released_wallet(hint))
        )
        abused = self.rows[before]
        for i in range(self.scaled(spec["events"])):
            self.emit(
                at + 120_000 + i * self.integer(2_000, 15_000),
                {
                    "org": org.id,
                    "session": abused["session"],
                    "template_id": abused["template_id"],
                    "template_version": abused["template_version"],
                    "event_type": "request_fetch_limit_exceeded",
                    "request_fetch_count": 3,
                    "network_hint": hint,
                    "device_platform": "unknown",
                    "device_unrecognised": True,
                },
                label,
            )

    def _episode_stale_status_spike(
        self, spec: dict[str, Any], day: int, label: tuple[str, str]
    ) -> None:
        org = self._pick_org()
        at = self.working_day_time(day)
        for _ in range(self.scaled(spec["sessions"])):
            self.session(
                org,
                at + self.integer(0, HOUR_MS),
                label,
                Force(
                    result="rejected",
                    codes=("status_stale",),
                    status=("stale", self.integer(400, 900)),
                ),
            )


def synthesize(
    config: dict[str, Any], generator: Generator | None = None
) -> tuple[pd.DataFrame, dict[str, list[str]]]:
    """The synthetic event frame (with credential counts; hidden columns dropped) and the episode
    ids per scenario. `generator`: a Generator subclass for `config` (the stress set,
    pipeline/stress.py); default the plain Generator."""
    generator = generator or Generator(config)
    generator.normal_traffic()
    generator.anomalies()
    frame = pd.DataFrame(generator.rows, dtype=object)  # None stays None (pandas 3)
    frame = frame.sort_values(["_t", "seq"], kind="stable").reset_index(drop=True)
    frame["seq"] = list(range(len(frame)))
    frame = credential_counts(frame)
    frame["occurred_at"] = [from_ms(int(t)) for t in frame["_t"]]
    return frame.drop(columns=["_credential", "_identified"]), generator.episodes


def period_bounds(config: dict[str, Any]) -> tuple[datetime, datetime]:
    start = period_start(config)
    return start, from_ms(to_ms(start) + int(config["period"]["days"]) * DAY_MS)
