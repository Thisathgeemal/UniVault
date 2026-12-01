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
    note: 'හිමිකරුවන් ඔබගේ ආයතනය දකින්නේ මේ ආකාරයටයි.',
    loading: 'පැතිකඩ පූරණය වෙමින්…',
    loadFailed: 'පැතිකඩ පූරණය කිරීමට නොහැකි විය.',
    organisation: 'ලියාපදිංචි ආයතනය',
    displayName: 'පෙන්වන නම',
    website: 'වෙබ් අඩවිය',
    description: 'විස්තරය',
    updatedAt: 'අවසන් වරට වෙනස් කළේ',
    notProvided: 'සපයා නැත',
    neverChanged: 'කිසිවිට වෙනස් කර නැත',
    newTab: '(නව පටිත්තක විවෘත වේ)',
  },
};
