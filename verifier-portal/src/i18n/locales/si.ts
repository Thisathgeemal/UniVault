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
    activeVerifications: 'ක්‍රියාත්මක සත්‍යාපන', // needs native-speaker review (Decision 042)
    verificationHistory: 'සත්‍යාපන ඉතිහාසය', // needs native-speaker review (Decision 045)
    requestTemplates: 'ඉල්ලීම් අච්චු',
    profile: 'ආයතනික පැතිකඩ',
  },
  comingSoon: {
    badge: 'ළඟදීම',
    dashboard: {
      title: 'ඔබගේ සත්‍යාපන එක බැල්මකින්',
      description: 'ඔබගේ ආයතනය පරීක්ෂා කළ අක්තපත්‍ර ගණන සහ නවතම ප්‍රතිඵල.',
    },
  },
  // needs native-speaker review (new with Decision 041, 1 Dec 2026; the live screen with Decision 042, 2 Dec 2026)
  verify: {
    description:
      'ඔබගේ ආයතනයට දැනගත යුතු දේ තෝරා QR කේතය පෙන්වන්න. බෙදා ගන්නේ කුමක්දැයි හිමිකරු පසුම්බියේදී තීරණය කරයි.',
    choose: 'ඔබට පරීක්ෂා කිරීමට අවශ්‍ය කුමක්ද?',
    start: 'සත්‍යාපනය ආරම්භ කරන්න',
    starting: 'ආරම්භ වෙමින්…',
    none: {
      title: 'කිසිදු අච්චුවක් සක්‍රිය නැත',
      administrator: 'පළමුව ඉල්ලීම් අච්චුවක් සක්‍රිය කරන්න.',
      officer: 'ඉල්ලීම් අච්චුවක් සක්‍රිය කරන ලෙස පරිපාලකයෙකුගෙන් ඉල්ලන්න.',
    },
    qrAlt: 'UniVault පසුම්බියෙන් ස්කෑන් කිරීමට QR කේතය',
    expiresAt: '{{time}} ට කල් ඉකුත් වේ (Asia/Colombo)',
    timeLeft: 'ඉතිරි කාලය',
    announceLastMinute: 'මිනිත්තු 1 ක් ඉතිරියි – QR කේතය ඉක්මනින් කල් ඉකුත් වේ',
    announceExpired: 'කාලය අවසන්',
    timeUp: 'කාලය අවසන්. සේවාදායකය සමඟ පරීක්ෂා කරමින්…',
    fullScreenTitle: 'UniVault පසුම්බියෙන් ස්කෑන් කරන්න',
    keep: 'මෙම QR කේතය තබා ගන්න',
    loading: 'සත්‍යාපනය පූරණය වෙමින්…',
    startedAt: '{{time}} ට ආරම්භ විය',
    reference: 'යොමුව',
    unknownTemplate: 'සත්‍යාපනය',
    reconnecting: 'නැවත සම්බන්ධ වෙමින්… පෙන්වන තත්ත්වය යාවත්කාලීන නොවිය හැක.',
    notFound: {
      title: 'සැසිය හමු නොවීය',
      message: 'මෙම සත්‍යාපනය නොපවතී, නැතහොත් එය වෙනත් ආයතනයකට අයත් වේ.',
    },
    qrNotShown: {
      title: 'QR කේතය නැවත පෙන්විය නොහැක',
      message:
        'එය පෙන්වන්නේ සත්‍යාපනය ආරම්භ කළ තිරයේ පමණි. හිමිකරුට තවමත් ස්කෑන් කිරීමට අවශ්‍ය නම්, මෙය අවලංගු කර නව සත්‍යාපනයක් ආරම්භ කරන්න.',
    },
    viewResultLater: 'ඊළඟ නිකුතුවේදී ලබා ගත හැක',
    actions: {
      fullScreen: 'සම්පූර්ණ තිරයේ පෙන්වන්න',
      closeFullScreen: 'සම්පූර්ණ තිරය වසන්න',
      new: 'නව QR කේතයක්',
      cancel: 'සත්‍යාපනය අවලංගු කරන්න',
      startNew: 'නව සත්‍යාපනයක් ආරම්භ කරන්න',
      viewResult: 'ප්‍රතිඵලය බලන්න',
      backToList: 'ක්‍රියාත්මක සත්‍යාපන වෙත ආපසු',
    },
    confirmNew: {
      title: 'නව QR කේතයක් සාදන්නද?',
      message: 'මෙම QR කේතය වහාම ක්‍රියා විරහිත වේ, දැන් එය ස්කෑන් කළ හිමිකරුවෙකුට ද එසේමය.',
    },
    confirmCancel: {
      title: 'මෙම සත්‍යාපනය අවලංගු කරන්නද?',
      message: 'QR කේතය වහාම ක්‍රියා විරහිත වේ. පසුව නව සත්‍යාපනයක් ආරම්භ කළ හැක.',
    },
    steps: {
      label: 'සත්‍යාපනයේ ප්‍රගතිය',
      waiting: 'පසුම්බිය බලාපොරොත්තුවෙන්',
      opened: 'පසුම්බිය ඉල්ලීම විවෘත කළා',
      received: 'ප්‍රතිචාරය ලැබුණි',
      result: 'ප්‍රතිඵලය',
      complete: 'සම්පූර්ණයි',
      current: 'වත්මන් පියවර',
      upcoming: 'ආරම්භ කර නැත',
    },
    /** The short word of a state's badge. */
    badges: {
      pending: 'බලාපොරොත්තුවෙන්',
      request_retrieved: 'විවෘත විය',
      response_received: 'පරීක්ෂා කරමින්',
      verified: 'සත්‍යාපිතයි',
      rejected: 'අසාර්ථකයි',
      declined: 'ප්‍රතික්ෂේප කළා',
      expired: 'කල් ඉකුත්',
      cancelled: 'අවලංගුයි',
    },
    states: {
      pending: {
        title: 'හිමිකරු බලාපොරොත්තුවෙන්…',
        message: 'UniVault පසුම්බියෙන් QR කේතය ස්කෑන් කරන ලෙස හිමිකරුගෙන් ඉල්ලන්න.',
      },
      request_retrieved: {
        title: 'හිමිකරුගේ දුරකථනයේ විවෘත විය',
        message: 'පසුම්බිය ඉල්ලීම විවෘත කළා. ඔබ ඉල්ලන දේ හිමිකරු දකින අතර එය බෙදා ගන්නවාද යන්න තීරණය කරයි.',
      },
      response_received: {
        title: 'ප්‍රතිචාරය පරීක්ෂා කරමින්…',
        message: 'හිමිකරු ප්‍රතිචාරයක් බෙදා ගත්තා. එය පරීක්ෂා කෙරෙමින් පවතී.',
      },
      verified: {
        title: 'සත්‍යාපනය සාර්ථකයි',
        message: 'ප්‍රතිචාරය පරීක්ෂා කර පිළිගන්නා ලදී.',
      },
      rejected: {
        title: 'සත්‍යාපනය අසාර්ථකයි',
        message: 'ප්‍රතිචාරය පිළිගත නොහැකි විය.',
      },
      declined: {
        title: 'හිමිකරු බෙදා ගැනීම ප්‍රතික්ෂේප කළා',
        message: 'කිසිවක් බෙදා නොගත්තේය. ඔබට නව සත්‍යාපනයක් ආරම්භ කළ හැක.',
      },
      expired: {
        title: 'මෙම ඉල්ලීම කල් ඉකුත් විය',
        message: 'කිසිවෙකු නියමිත වේලාවට පිළිතුරු දුන්නේ නැත. ඉදිරියට යාමට නව සත්‍යාපනයක් ආරම්භ කරන්න.',
      },
      cancelled: {
        title: 'සත්‍යාපනය අවලංගු කරන ලදී',
        message: 'මෙම QR කේතය තවදුරටත් ක්‍රියා නොකරයි.',
      },
    },
    /** Why a response was not accepted (the backend's reasonCode); any other code: generic. */
    reasons: {
      generic: 'ප්‍රතිචාරය පිළිගත නොහැකි විය.',
      invalid_signature: 'අක්තපත්‍රයේ අත්සන වලංගු නැත.',
      issuer_not_accepted: 'මෙම පරීක්ෂාව පිළි නොගන්නා ආයතනයක් විසින් අක්තපත්‍රය නිකුත් කර ඇත.',
      credential_revoked: 'අක්තපත්‍රය එහි නිකුත් කරන්නා විසින් අවලංගු කර ඇත.',
      credential_expired: 'අක්තපත්‍රය කල් ඉකුත් වී ඇත.',
      holder_binding_failed: 'ප්‍රතිචාරය සාදා ඇත්තේ අක්තපත්‍රය අයත් පසුම්බිය මගින් නොවේ.',
      claims_missing: 'මෙම පරීක්ෂාවට අවශ්‍ය සියල්ල ප්‍රතිචාරයේ නැත.',
      dev_simulated: 'සංවර්ධනයේදී අනුකරණය කළා: කිසිදු ප්‍රතිචාරයක් පරීක්ෂා කළේ නැත.',
    },
    errors: {
      start: 'සත්‍යාපනය ආරම්භ කිරීමට නොහැකි විය.',
      notEnabled: 'මෙම අච්චුව ඔබගේ ආයතනය සඳහා තවදුරටත් සක්‍රිය නැත.',
      noKey: 'අත්සන් යතුරක් නැත. ආයතන පැතිකඩ පරීක්ෂා කරන ලෙස පරිපාලකයෙකුගෙන් ඉල්ලන්න.',
      cancel: 'සත්‍යාපනය අවලංගු කිරීමට නොහැකි විය.',
    },
  },
  // needs native-speaker review (new with Decision 045, 2 Dec 2026: the whole history section)
  history: {
    description:
      'අවසන් වූ සත්‍යාපන, නවතම ඒවා මුලින්. පරිපාලකයින්ට මුළු ආයතනයම ද, නිලධාරීන්ට ඔවුන් ආරම්භ කළ සත්‍යාපන ද පෙනේ.',
    caption: 'අවසන් වූ සත්‍යාපන, නවතම ඒවා මුලින්',
    columns: {
      date: 'දිනය සහ වේලාව',
      reference: 'යොමුව',
      template: 'අච්චුව',
      credential: 'අක්තපත්‍ර වර්ගය',
      result: 'ප්‍රතිඵලය',
      startedBy: 'ආරම්භ කළේ',
    },
    dateTime: '{{time}} ({{offset}})',
    templateVersion: '{{name}} (අනුවාදය {{version}})',
    unknownTemplate: 'අච්චුව තවදුරටත් නොමැත',
    requested: '{{type}} (ඉල්ලූ)',
    unknownType: 'නොදන්නා වර්ගය',
    results: {
      accepted: 'පිළිගත්තා',
      rejected: 'ප්‍රතික්ෂේප කළා',
      declined: 'ප්‍රතික්ෂේප විය',
      expired: 'කල් ඉකුත් විය',
      cancelled: 'අවලංගු කළා',
    },
    filters: {
      title: 'පෙරහන්',
      from: 'සිට',
      to: 'දක්වා',
      result: 'ප්‍රතිඵලය',
      template: 'අච්චුව',
      anyTemplate: 'සියලු අච්චු',
      reference: 'යොමුව',
      referenceHint: 'යොමුවේ අක්ෂර අවම වශයෙන් 4 ක්, උදා. 1C26.',
      clearReference: 'යොමුව ඉවත් කරන්න',
      startedBy: 'ආරම්භ කළේ',
      anyone: 'ඕනෑම අයෙක්',
      clear: 'පෙරහන් ඉවත් කරන්න',
    },
    shown_one: 'සත්‍යාපන {{count}} ක් පෙන්වයි',
    shown_other: 'සත්‍යාපන {{count}} ක් පෙන්වයි',
    more: 'තවත් ඇත.',
    loadMore: 'තවත් පෙන්වන්න',
    loadingMore: 'තවත් පූරණය වෙමින්…',
    end: 'එපමණයි.',
    loading: 'ඉතිහාසය පූරණය වෙමින්…',
    loadFailed: 'ඉතිහාසය පූරණය කළ නොහැකි විය.',
    empty: {
      title: 'මෙම පෙරහන්වලට ගැළපෙන සත්‍යාපන නැත',
      description: 'පෙරහන් වෙනස් කරන්න, නැතහොත් ඉවත් කරන්න.',
    },
    none: {
      title: 'තවම අවසන් වූ සත්‍යාපන නැත',
      description: 'සත්‍යාපන අවසන් වූ පසු ඒවා මෙහි දිස්වේ.',
    },
    viewAll: 'සම්පූර්ණ ඉතිහාසය බලන්න',
    detail: {
      back: 'ඉතිහාසය වෙත ආපසු',
      reference: 'යොමුව {{reference}}',
      started: 'ආරම්භ විය',
      ended: 'අවසන් විය',
      timeline: 'සිදු වූ දේ',
      loadFailed: 'මෙම සත්‍යාපනය පූරණය කළ නොහැකි විය.',
      notFound: {
        title: 'සත්‍යාපනය හමු නොවීය',
        description: 'එය නොපවතී, නැතහොත් ඔබට බැලිය හැකි එකක් නොවේ.',
      },
    },
    timeline: {
      pending: 'සත්‍යාපනය ආරම්භ විය; QR කේතය පෙන්වන ලදී',
      request_retrieved: 'හිමිකරුගේ පසුම්බිය ඉල්ලීම විවෘත කළා',
      response_received: 'පසුම්බියෙන් ප්‍රතිචාරයක් ලැබුණා',
      verified: 'සත්‍යාපනය සාර්ථකයි',
      rejected: 'සත්‍යාපනය අසාර්ථකයි',
      declined: 'හිමිකරු බෙදා ගැනීම ප්‍රතික්ෂේප කළා',
      expired: 'ඉල්ලීම කල් ඉකුත් විය',
      cancelled: 'සත්‍යාපනය අවලංගු කළා',
    },
    declinedReasons: {
      access_denied: 'හිමිකරු පසුම්බියේදී එපා කීවා.',
      other: 'පසුම්බිය බෙදා නොගෙන ඉල්ලීම අවසන් කළා.',
    },
  },
  // needs native-speaker review (new with Decision 042, 2 Dec 2026)
  sessions: {
    description: 'ඔබගේ ආයතනයේ ක්‍රියාත්මක වන සත්‍යාපන සහ පසුගිය පැය 24 තුළ අවසන් වූ ඒවා.',
    active: 'ක්‍රියාත්මකයි',
    recent: 'පසුගිය පැය 24 තුළ අවසන් විය',
    loading: 'සත්‍යාපන පූරණය වෙමින්…',
    loadFailed: 'සත්‍යාපන පූරණය කිරීමට නොහැකි විය.',
    empty: {
      title: 'ක්‍රියාත්මක සත්‍යාපනයක් නැත',
      description: 'එකක් ආරම්භ කර හිමිකරුට එහි QR කේතය පෙන්වන්න.',
    },
    recentEmpty: 'පසුගිය පැය 24 තුළ කිසිදු සත්‍යාපනයක් අවසන් නොවීය.',
    createdBy: '{{name}} විසින් ආරම්භ කළා',
    started: '{{time}} ට ආරම්භ විය',
    remaining: 'ඉතිරි කාලය',
    completed: '{{time}} ට අවසන් විය',
  },
  // needs native-speaker review (new with Decision 040, 1 Dec 2026)
  templates: {
    description:
      'ඔබගේ ආයතනයට හිමිකරුවන්ගෙන් ඉල්ලිය හැකි දේ. සෑම අච්චුවක්ම එහි අරමුණට අවශ්‍ය දේ පමණක් ඉල්ලයි, එබැවින් අච්චු වෙනස් කළ නොහැක.',
    loading: 'අච්චු පූරණය වෙමින්…',
    loadFailed: 'අච්චු පූරණය කිරීමට නොහැකි විය.',
    readOnly: 'අච්චු සක්‍රිය හෝ අක්‍රිය කළ හැක්කේ පරිපාලකයින්ට පමණි.',
    enabled: 'සක්‍රියයි',
    notEnabled: 'සක්‍රිය නැත',
    disabled: 'අක්‍රිය කරන ලදී',
    toggle: 'මෙම අච්චුව භාවිත කරන්න',
    historyOf: 'නවතම වෙනස්කම්: {{name}}',
    setUp: 'UniVault විසින් සකසන ලදී',
    enabledToast: '{{name}} සක්‍රිය කරන ලදී.',
    disabledToast: '{{name}} තවදුරටත් සක්‍රිය නැත.',
    changeFailed: 'අච්චුව වෙනස් කිරීමට නොහැකි විය.',
    credentialTypes: 'අක්තපත්‍ර වර්ගය',
    acceptedIssuers: 'පිළිගන්නා නිකුත් කරන්නන්',
    anyIssuer: 'මෙම අක්තපත්‍ර වර්ගය නිකුත් කරන ඕනෑම UniVault නිකුත් කරන්නෙකු',
    fromIssuer: 'අක්තපත්‍රය නිකුත් කළ ආයතනය ලෙස පෙන්වයි',
    attributes: 'ඉල්ලන දේ',
    attributesOf: 'ඉල්ලන දේ: {{name}}',
    whyHint: 'අවශ්‍ය වන්නේ ඇයි දැයි බැලීමට අයිතමයක් විවෘත කරන්න.',
    // Required / Optional with an icon on every claim (Decision 047): needs native-speaker review (3 Dec 2026)
    required: 'අනිවාර්යයි',
    optional: 'විකල්පයි',
    technical: 'තාක්ෂණික විස්තර',
    version: '{{id}}, අනුවාදය {{version}}: DCQL විමසුම (OpenID4VP 1.0)',
    copy: 'විමසුම පිටපත් කරන්න',
    copied: 'පිටපත් කළා',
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
      // needs native-speaker review (3 Dec 2026)
      purpose: 'අභ්‍යන්තර විස්තරය (හිමිකරුවන්ට නොපෙන්වයි)',
      contactEmail: 'සම්බන්ධතා විද්‍යුත් තැපෑල',
    },
    hints: {
      displayName: 'හිමිකරුවන් ඔබව හඳුනන නම.',
      displayNameSi: 'පසුම්බිය සිංහලෙන් භාවිත කරන හිමිකරුවන්ට පෙන්වයි.',
      legalName: 'ලියාපදිංචි කර ඇති පරිදි.',
      businessRegistrationNo: 'UniVault සඳහා පමණි. හිමිකරුවන්ට නොපෙනේ.',
      website: 'https:// වලින් ආරම්භ වේ. හිමිකරුවන්ට සත්කාරක නම පෙනේ.',
      privacyPolicyUrl: 'https:// වලින් ආරම්භ වේ. හිමිකරුවන්ට එය විවෘත කළ හැක.',
      // needs native-speaker review (3 Dec 2026)
      purpose:
        'ඔබගේ කාර්ය මණ්ඩලයට සහ UniVault වෙත පමණි. හිමිකරුවන්ට මෙම පෙළ වෙනුවට ඉල්ලීම් සැකිල්ලේ ස්ථාවර අරමුණ පෙනේ.',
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
      // needs native-speaker review (3 Dec 2026)
      mixedScripts:
        'නමක අක්ෂර මාලා මිශ්‍ර නොකරන්න (උදාහරණයක් ලෙස ලතින් අකුරු සමඟ සිරිලික් හෝ ග්‍රීක අකුරු). සිංහල සහ දෙමළ ඉංග්‍රීසි අකුරු සමඟ භාවිත කළ හැක.',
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
      // needs native-speaker review (3 Dec 2026)
      legalName: 'නීතිමය නම: {{name}}',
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
