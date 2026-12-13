"""The evaluation notebook runs headless (CI-like) on the small fixture, not the full data."""

from __future__ import annotations

from pathlib import Path

import nbformat
import pytest
from nbclient import NotebookClient

from pipeline.common import SERVICE_DIR

NOTEBOOK = SERVICE_DIR / "notebooks" / "ai-evaluation.ipynb"


def test_the_notebook_has_the_planned_sections() -> None:
    nb = nbformat.read(NOTEBOOK, as_version=4)  # type: ignore[no-untyped-call]
    text = "\n".join(c.source for c in nb.cells if c.cell_type == "markdown")
    for n in range(1, 12):
        assert f"## {n}. " in text, n
    assert "MPR §3.7.5" in text and "Table 3.5" in text
    assert nb.metadata["kernelspec"]["name"] == "python3"
    code = "\n".join(c.source for c in nb.cells if c.cell_type == "code")
    assert "evaluate(" in code and ".fit(" not in code and "choose_threshold" not in code


# the kernel's own start-up warnings on Windows (zmq / tornado event loop, jupyter paths) are not
# the notebook's: the test checks that every cell runs and shows its outputs
@pytest.mark.filterwarnings("ignore::RuntimeWarning")
@pytest.mark.filterwarnings("ignore::DeprecationWarning")
@pytest.mark.filterwarnings("ignore::UserWarning")
@pytest.mark.filterwarnings("ignore::ResourceWarning")
def test_the_notebook_executes_headless_on_the_small_fixture(
    small_eval_paths: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AI_EVAL_PATHS", str(small_eval_paths))
    nb = nbformat.read(NOTEBOOK, as_version=4)  # type: ignore[no-untyped-call]
    for cell in nb.cells:
        if cell.cell_type == "code":
            cell.outputs = []
    client = NotebookClient(
        nb,
        kernel_name="python3",
        timeout=600,
        resources={"metadata": {"path": str(NOTEBOOK.parent)}},
    )
    client.execute()
    outputs = [o for c in nb.cells if c.cell_type == "code" for o in c.outputs]
    assert not [o for o in outputs if o.output_type == "error"]
    images = [str(o.get("data", {}).get("text/html", "")) for o in outputs]
    images = [h for h in images if h.startswith("<img alt=") and "data:image/png;base64," in h]
    assert len(images) == 10
    assert all('alt=""' not in h for h in images)
    text = "".join(str(o.get("text", "")) for o in outputs)
    assert "integrity" in text and "model" in text
