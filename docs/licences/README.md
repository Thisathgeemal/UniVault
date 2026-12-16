# Third-party licences: fonts and assets

Licences of bundled assets that are not npm code dependencies (those carry their own licence files in `node_modules`).

| Asset                                        | Used by                                                                                                                         | Licence                         | Licence text                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Noto Sans Sinhala (400, 600)                 | Wallet: every Sinhala text (`@expo-google-fonts/noto-sans-sinhala` 0.4.2, bundled in the app)                                   | SIL Open Font License 1.1 (OFL) | [`wallet/assets/fonts/NotoSansSinhala-OFL.txt`](../../wallet/assets/fonts/NotoSansSinhala-OFL.txt); shown in Settings → About |
| Noto Sans (400, 500, 600)                    | Wallet: Latin text (`@expo-google-fonts/noto-sans` 0.4.2)                                                                       | SIL Open Font License 1.1 (OFL) | the package's licence file                                                                                                    |
| Noto Sans, Noto Sans Sinhala, JetBrains Mono | Portals (`@fontsource/*` 5.3.0, self-hosted woff2, `font-display: swap`; Noto Sans Sinhala first for `lang="si"`, Decision 094) | SIL Open Font License 1.1 (OFL) | the packages' `LICENSE` files                                                                                                 |

**OFL 1.1 in short:** the fonts may be used, bundled and redistributed with software, also commercially, as long as the licence text
travels with them, the fonts are not sold on their own, and a modified font does not use the reserved name. The wallet bundles the
unmodified fonts and shows the Sinhala licence in About (Decisions 022 and 092).
