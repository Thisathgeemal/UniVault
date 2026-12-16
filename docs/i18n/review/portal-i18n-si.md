# Portals: Sinhala texts new on 16 Dec 2026 (Decision 094), for native-speaker review

The texts added by the portal language work, English and the developer's Sinhala draft. Terms as in [../glossary.md](../glossary.md).
They are also rows of the review sheets (`npm run i18n:export-review`: `portal-core-strings`, `issuer-portal-strings`); review them
there and import with `npm run i18n:import-review -- --app <portal-core|issuer-portal> --csv <file>` ([../review-guide.md](../review-guide.md)).

| Sheet         | Key                                        | English                                                                                                                   | Sinhala (draft)                                                                                |
| ------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| issuer-portal | `holders.errors.mixedScripts`              | Use Sinhala, Tamil or English letters. Do not mix in look-alike letters from other alphabets (such as Cyrillic or Greek). | සිංහල, දෙමළ හෝ ඉංග්‍රීසි අකුරු භාවිත කරන්න. වෙනත් හෝඩිවල (සිරිලික් හෝ ග්‍රීක් වැනි) සමාන පෙනුමැති අකුරු මිශ්‍ර නොකරන්න. |
| portal-core   | `language.pseudo`                          | Pseudo (development)                                                                                                      | ව්‍යාජ (සංවර්ධනය)                                                                                |
| portal-core   | `settings.preferences.languageHintProfile` | Used for every page of this portal. Saved to your profile, so it follows you to another browser.                          | මෙම ද්වාරයේ සෑම පිටුවක් සඳහාම භාවිත වේ. ඔබගේ පැතිකඩෙහි සුරැකේ, එබැවින් වෙනත් බ්‍රවුසරයකදීත් එය ඔබ සමඟ පැමිණේ.  |
| portal-core   | `settings.preferences.saved`               | Saved to your profile.                                                                                                    | ඔබගේ පැතිකඩෙහි සුරකින ලදී.                                                                          |
| portal-core   | `settings.preferences.saveFailed`          | The language is used in this browser, but it could not be saved to your profile. Try choosing it again later.             | භාෂාව මෙම බ්‍රවුසරයේ භාවිත වේ, නමුත් එය ඔබගේ පැතිකඩෙහි සුරැකීමට නොහැකි විය. පසුව නැවත තෝරා බලන්න.           |

Questions for the reviewer: is "හෝඩිය" (alphabet) understood by office staff, or is "අක්ෂර මාලාව" better? Is "පැතිකඩ" the usual word for
an account profile on Sinhala websites?
