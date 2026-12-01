// needs native-speaker review (every string of this file, 1 Dec 2026)
/**
 * Sinhala (සිංහල) UI strings of the verifier portal, in Unicode Sinhala script. Drafted by the developer for the
 * prototype (NFR-02); every string still needs review by a native speaker before release. Terms used:
 * verifier = සත්‍යාපක, verification = සත්‍යාපනය, credential = අක්තපත්‍රය, holder = හිමිකරු.
 */
import type { Messages } from './en.js';

export const si: Messages = {
  app: {
    name: 'UniVault සත්‍යාපක ද්වාරය',
    roleTag: 'සත්‍යාපක ද්වාරය',
  },
  login: {
    subtitle: 'අක්තපත්‍ර පරීක්ෂා කරන ආයතනවල කාර්ය මණ්ඩලය සඳහා.',
  },
  nav: {
    newVerification: 'නව සත්‍යාපනය',
    verificationLog: 'සත්‍යාපන ලොගය',
    requestTemplates: 'ඉල්ලීම් අච්චු',
    profile: 'ආයතනික පැතිකඩ',
  },
  comingSoon: {
    badge: 'ළඟදීම',
    dashboard: {
      title: 'ඔබගේ සත්‍යාපන එක බැල්මකින්',
      description: 'ඔබගේ ආයතනය පරීක්ෂා කළ අක්තපත්‍ර ගණන සහ නවතම ප්‍රතිඵල.',
    },
    newVerification: {
      title: 'හිමිකරුවෙකුගෙන් අක්තපත්‍රයක් ඉල්ලන්න',
      description:
        'ඔබගේ ආයතනයට දැනගත යුතු දේ තෝරා QR කේතයක් පෙන්වන්න. බෙදා ගන්නේ කුමක්දැයි හිමිකරු පසුම්බියේදී තීරණය කරයි.',
    },
    verificationLog: {
      title: 'ඔබගේ ආයතනය පරීක්ෂා කළ දේ',
      description: 'සෑම සත්‍යාපනයක්ම එහි වේලාව සහ ප්‍රතිඵලය සමඟ.',
    },
    requestTemplates: {
      title: 'ඔබගේ ආයතනය නිතර භාවිත කරන ඉල්ලීම්',
      description: 'උදාහරණයක් ලෙස "වයස 18 ට වැඩි" පමණක්, හෝ සේවා යෝජකයා සහ තනතුර.',
    },
  },
  profile: {
    loading: 'පැතිකඩ පූරණය වෙමින්…',
    loadFailed: 'පැතිකඩ පූරණය කිරීමට නොහැකි විය.',
    verifiedAt: '{{time}} දින UniVault විසින් සත්‍යාපනය කරන ලදී.',
    unverified: 'UniVault විසින් තවම සත්‍යාපනය කර නැත. එතෙක් හිමිකරුවන්ට අනතුරු ඇඟවීමක් පෙනේ.',
    readOnly: 'පැතිකඩ වෙනස් කළ හැක්කේ පරිපාලකයින්ට පමණි.',
    notProvided: 'සපයා නැත',
    fields: {
      displayName: 'පෙන්වන නම',
      displayNameSi: 'සිංහලෙන් පෙන්වන නම',
      legalName: 'නීත්‍යානුකූල නම',
      businessRegistrationNo: 'ව්‍යාපාර ලියාපදිංචි අංකය',
      website: 'වෙබ් අඩවිය',
      privacyPolicyUrl: 'රහස්‍යතා ප්‍රතිපත්තිය',
      purpose: 'අරමුණ',
      contactEmail: 'සම්බන්ධතා විද්‍යුත් තැපෑල',
    },
    hints: {
      displayName: 'හිමිකරුවන් ඔබව හඳුනන නම.',
      displayNameSi: 'පසුම්බිය සිංහලෙන් භාවිත කරන හිමිකරුවන්ට පෙන්වයි.',
      legalName: 'ලියාපදිංචි කර ඇති පරිදි.',
      businessRegistrationNo: 'UniVault සඳහා පමණි. හිමිකරුවන්ට නොපෙනේ.',
      website: 'https:// වලින් ආරම්භ වේ. හිමිකරුවන්ට සත්කාරක නම පෙනේ.',
      privacyPolicyUrl: 'https:// වලින් ආරම්භ වේ. හිමිකරුවන්ට එය විවෘත කළ හැක.',
      purpose: 'ඔබ හිමිකරුවන්ගෙන් දත්ත ඉල්ලන්නේ ඇයිදැයි එක් වාක්‍යයකින්.',
      contactEmail: 'UniVault සඳහා පමණි. හිමිකරුවන්ට නොපෙනේ.',
    },
    problems: {
      required: 'අගයක් ඇතුළත් කරන්න.',
      tooShort: 'අවම වශයෙන් අකුරු 2ක් භාවිත කරන්න.',
      tooLong: 'උපරිම වශයෙන් අකුරු {{max}}ක් භාවිත කරන්න.',
      noHtml: '< සහ > යන අක්ෂරවලට අවසර නැත.',
      sinhala: 'නම සිංහලෙන් ඇතුළත් කරන්න.',
      url: 'https:// වලින් ආරම්භ වන ලිපිනයක් ඇතුළත් කරන්න.',
      email: 'වලංගු විද්‍යුත් තැපැල් ලිපිනයක් ඇතුළත් කරන්න.',
      registration: 'අකුරු, ඉලක්කම්, හිස්තැන් සහ / . - පමණක් භාවිත කරන්න.',
      server: 'සේවාදායකය මෙම අගය පිළිගත්තේ නැත.',
    },
    form: {
      label: 'ආයතනික පැතිකඩ',
      summary: 'ගැටලුවක් ඇත',
      notice:
        'ඔබ නමක්, නීත්‍යානුකූල නම හෝ වෙබ් අඩවිය වෙනස් කළහොත්, UniVault ඔබගේ ආයතනය නැවත සත්‍යාපනය කරන තෙක් සත්‍යාපිත ලාංඡනය ඉවත් වේ.',
      loses: 'මෙය සුරැකීමෙන් UniVault නැවත සත්‍යාපනය කරන තෙක් සත්‍යාපිත ලාංඡනය ඉවත් වේ.',
      save: 'වෙනස්කම් සුරකින්න',
      saving: 'සුරකිමින්…',
      saved: 'පැතිකඩ සුරකින ලදී.',
      discard: 'වෙනස්කම් ඉවතලන්න',
    },
    preview: {
      title: 'හිමිකරුවන් ඔබව දකින ආකාරය',
      language: 'පෙරදසුනේ භාෂාව',
      en: 'ඉංග්‍රීසි',
      si: 'සිංහල',
      noName: 'තවම නමක් නැත',
      noWebsite: 'වෙබ් අඩවියක් නැත',
      verified: 'UniVault විසින් සත්‍යාපිතයි',
      pending: 'සත්‍යාපනය බලාපොරොත්තුවෙන්',
      privacy: 'රහස්‍යතා ප්‍රතිපත්තිය',
      fallback: 'සිංහල නමක් නොමැති නම් හිමිකරුවන්ට ඉංග්‍රීසි නම පෙනේ.',
    },
    keys: {
      title: 'අත්සන් යතුර',
      description:
        'හිමිකරුවන්ට ඔබගේ ඉල්ලීම් මෙම යතුරෙන් අත්සන් කෙරේ. පුද්ගලික යතුර සේවාදායකයේ පමණක් පවතින අතර කිසිවිට නොපෙන්වයි.',
      kid: 'යතුරු හැඳුනුම',
      createdAt: 'සාදන ලදී',
      retired: 'විශ්‍රාමික යතුරු',
      copy: 'යතුරු හැඳුනුම පිටපත් කරන්න',
      copied: 'පිටපත් කළා',
      none: 'තවම අත්සන් යතුරක් නැත. හිමිකරුවන්ගෙන් අක්තපත්‍ර ඉල්ලීමට පෙර එකක් සාදන්න.',
      rotate: 'නව යතුරක් සාදන්න',
      rotating: 'සාදමින්…',
      success: 'නව අත්සන් යතුරක් සක්‍රියයි.',
      failed: 'නව යතුර සෑදීමට නොහැකි විය.',
      envMode: 'මෙම සේවාදායකයේ යතුරු සෑදිය නොහැක. සේවාදායක පරිපාලකගෙන් විමසන්න.',
      loadFailed: 'අත්සන් යතුර පූරණය කිරීමට නොහැකි විය.',
      confirmTitle: 'නව අත්සන් යතුරක් සාදන්නද?',
      confirmMessage:
        'නව ඉල්ලීම් නව යතුරෙන් අත්සන් කෙරේ. වත්මන් යතුරෙන් අත්සන් කළ විවෘත ඉල්ලීම් ක්‍රියා නොකරයි: ඒවා නැවත සාදන්න.',
      cancel: 'අවලංගු කරන්න',
    },
    history: {
      title: 'වෙනස්කම් ඉතිහාසය',
      changed: 'වෙනස් කළේ: {{fields}}',
      by: '{{name}} විසින්',
      verified: 'UniVault විසින් සත්‍යාපනය කරන ලදී',
      unverified: 'සත්‍යාපනය ඉවත් කරන ලදී',
      none: 'තවම වෙනස්කම් නැත.',
      loadFailed: 'වෙනස්කම් ඉතිහාසය පූරණය කිරීමට නොහැකි විය.',
    },
  },
};
