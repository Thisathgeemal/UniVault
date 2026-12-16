// needs native-speaker review
/**
 * Sinhala (සිංහල) UI strings, in Unicode Sinhala script. Drafted by the developer for the
 * prototype (NFR-02); EVERY string still needs review by a native speaker before release.
 * Same shape as en.ts (enforced by the `Messages` type and a test). Terms follow the issuer
 * portal: credential = අක්තපත්‍රය, issuer = නිකුත්කරු, holder = හිමිකරු, wallet = පසුම්බිය.
 * The status words and credential type names are COPIED from the issuer portal's si.ts
 * (credentials.statuses, credentialTypes); test/status.test.ts fails if they drift apart.
 * Technical names (UniVault, SD-JWT, Expo, Hermes, API, crypto-core, GET /health, HTTP,
 * EXPO_PUBLIC_API_BASE_URL, wallet/.env, SIL Open Font License) stay in Latin script.
 */
import type { Messages } from './en';

export const si: Messages = {
  app: {
    name: 'UniVault',
  },
  common: {
    tryAgain: 'නැවත උත්සාහ කරන්න',
    running: 'ක්‍රියාත්මක වෙමින්…',
    loading: 'පූරණය වෙමින්…',
    back: 'ආපසු',
    cancel: 'අවලංගු කරන්න',
  },
  language: {
    en: 'English',
    si: 'සිංහල',
    pseudo: 'ව්‍යාජ භාෂාව (සංවර්ධනය සඳහා)', // needs native-speaker review (Decision 092)
  },
  nativePrompts: {
    // needs native-speaker review (Decision 092)
    cameraPermission:
      'QR කේත ස්කෑන් කිරීමට UniVault කැමරාව භාවිත කරයි: නිකුත්කරුවෙකුගෙන් ලැබෙන අක්තපත්‍ර පිරිනැමීම් සහ ඔබේ අක්තපත්‍රය පරීක්ෂා කරන ආයතනයකින් ලැබෙන සත්‍යාපන ඉල්ලීම්.',
    // needs native-speaker review (Decision 092)
    faceIdPermission:
      'ඔබේ පසුම්බිය අගුළු හැරීමට සහ අක්තපත්‍රයක් බෙදා ගැනීමට පෙර තහවුරු කිරීමට UniVault Face ID භාවිත කරයි.',
  },
  appearance: {
    system: 'ස්වයංක්‍රීය',
    light: 'ආලෝකමත්',
    dark: 'අඳුරු',
  },
  tabs: {
    credentials: 'අක්තපත්‍ර',
    scan: 'ස්කෑන්',
    history: 'ඉතිහාසය',
    settings: 'සැකසුම්',
  },
  status: {
    valid: 'වලංගුයි',
    expired: 'කල් ඉකුත් වූ',
    revoked: 'අවලංගු කළ',
    replaced: 'ප්‍රතිස්ථාපනය කළ',
    notChecked: 'තවම පරීක්ෂා කර නැත',
    checking: 'පරීක්ෂා කරමින්…',
    deactivated: 'අක්‍රිය කළ', // needs native-speaker review (Decision 087)
  },
  credentialTypes: {
    EmploymentCredential: 'රැකියා අක්තපත්‍රය',
    KYCCredential: 'KYC අක්තපත්‍රය',
  },
  credentialCard: {
    expires: '{{date}} දින කල් ඉකුත් වේ',
    expiredOn: '{{date}} දින කල් ඉකුත් විය',
    issuedBy: 'නිකුත්කරු {{issuer}}',
    holder: 'හිමිකරු {{name}}',
    statusLabel: 'තත්ත්වය {{status}}',
    openHint: 'අක්තපත්‍රයේ විස්තර විවෘත කරයි',
    // needs native-speaker review
    replacedBy: 'නව අනුවාදයකින් ප්‍රතිස්ථාපනය කර ඇත',
  },
  lastChecked: {
    // needs native-speaker review
    justNow: 'මේ දැන් පරීක්ෂා කළා',
    // needs native-speaker review
    minutes_one: 'මිනිත්තු {{count}} කට පෙර පරීක්ෂා කළා',
    // needs native-speaker review
    minutes_other: 'මිනිත්තු {{count}} කට පෙර පරීක්ෂා කළා',
    // needs native-speaker review
    hours_one: 'පැය {{count}} කට පෙර පරීක්ෂා කළා',
    // needs native-speaker review
    hours_other: 'පැය {{count}} කට පෙර පරීක්ෂා කළා',
    // needs native-speaker review
    days_one: 'දින {{count}} කට පෙර පරීක්ෂා කළා',
    // needs native-speaker review
    days_other: 'දින {{count}} කට පෙර පරීක්ෂා කළා',
    // needs native-speaker review
    onDate: '{{date}} දින පරීක්ෂා කළා',
  },
  lastCheckedLong: {
    // needs native-speaker review
    justNow: 'අවසන් වරට පරීක්ෂා කළේ මේ දැන්',
    // needs native-speaker review
    minutes_one: 'අවසන් වරට පරීක්ෂා කළේ මිනිත්තු {{count}} කට පෙර',
    // needs native-speaker review
    minutes_other: 'අවසන් වරට පරීක්ෂා කළේ මිනිත්තු {{count}} කට පෙර',
    // needs native-speaker review
    hours_one: 'අවසන් වරට පරීක්ෂා කළේ පැය {{count}} කට පෙර',
    // needs native-speaker review
    hours_other: 'අවසන් වරට පරීක්ෂා කළේ පැය {{count}} කට පෙර',
    // needs native-speaker review
    days_one: 'අවසන් වරට පරීක්ෂා කළේ දින {{count}} කට පෙර',
    // needs native-speaker review
    days_other: 'අවසන් වරට පරීක්ෂා කළේ දින {{count}} කට පෙර',
    // needs native-speaker review
    onDate: 'අවසන් වරට පරීක්ෂා කළේ {{date}} දින',
  },
  detail: {
    // needs native-speaker review
    statusTitle: 'තත්ත්වය',
    status: {
      // needs native-speaker review
      valid: 'වලංගුයි. පරීක්ෂා කරන්නන් එය පිළිගනු ඇත.',
      // needs native-speaker review
      expired: 'මෙම අක්තපත්‍රය {{date}} දින කල් ඉකුත් විය.',
      // needs native-speaker review
      revoked: 'ආයතනය මෙම අක්තපත්‍රය අවලංගු කර ඇත. පරීක්ෂා කරන්නන් එය ප්‍රතික්ෂේප කරනු ඇත.',
      // needs native-speaker review
      replaced: 'මෙම අක්තපත්‍රයේ නව අනුවාදයක් ඇත.',
      // needs native-speaker review
      notChecked: 'තත්ත්වය තවම පරීක්ෂා කර නැත.',
      // needs native-speaker review
      checking: 'තත්ත්වය පරීක්ෂා කරමින්…',
      // needs native-speaker review (Decision 087)
      deactivated:
        'අක්‍රිය කළ — මෙම උපාංගය නැති වූ බව වාර්තා විය. ආයතනයට එය ඔබගේ නව උපාංගයට නැවත නිකුත් කළ හැක. පරීක්ෂා කරන්නන් මෙම පිටපත ප්‍රතික්ෂේප කරනු ඇත.',
    },
    // needs native-speaker review
    checkNow: 'දැන් පරීක්ෂා කරන්න',
    // needs native-speaker review
    connect: 'එය නැවත පරීක්ෂා කිරීමට අන්තර්ජාලයට සම්බන්ධ වන්න.',
    // needs native-speaker review
    always: 'පරීක්ෂා කරන්නන්ට සැමවිටම පෙන්වන',
    // needs native-speaker review
    issuer: 'නිකුත්කරු',
    // needs native-speaker review
    type: 'අක්තපත්‍ර වර්ගය',
    // needs native-speaker review
    issuedOn: 'නිකුත් කළ දිනය',
    // needs native-speaker review
    expiresOn: 'කල් ඉකුත් වන දිනය',
    // needs native-speaker review
    expiredOn: 'කල් ඉකුත් වූ දිනය',
    // needs native-speaker review
    credentialId: 'අක්තපත්‍ර හැඳුනුම් අංකය',
    // needs native-speaker review
    copy: 'පිටපත් කරන්න',
    // needs native-speaker review
    copyLabel: '{{label}} පිටපත් කරන්න',
    // needs native-speaker review
    copied: 'අක්තපත්‍ර හැඳුනුම් අංකය පිටපත් කළා',
    // needs native-speaker review
    copyFailed: 'අක්තපත්‍ර හැඳුනුම් අංකය පිටපත් කළ නොහැකි විය',
    // needs native-speaker review
    hidden: 'සඟවා ඇත',
    // needs native-speaker review
    show: 'පෙන්වන්න',
    // needs native-speaker review
    hide: 'සඟවන්න',
    // needs native-speaker review
    showLabel: '{{label}} පෙන්වන්න',
    // needs native-speaker review
    hideLabel: '{{label}} සඟවන්න',
    // needs native-speaker review
    calculated: 'නිකුත්කරු විසින් ගණනය කර ඇත',
    // needs native-speaker review
    photoOf: '{{name}} ගේ ඡායාරූපය',
    // needs native-speaker review
    openPhotoHint: 'ඡායාරූපය සම්පූර්ණ ප්‍රමාණයෙන් විවෘත කරයි',
    // needs native-speaker review
    closePhoto: 'ඡායාරූපය වසන්න',
    // needs native-speaker review
    photoUnavailable: 'මෙම ඡායාරූපය පෙන්විය නොහැක',
    // needs native-speaker review
    technical: 'තාක්ෂණික විස්තර',
    // needs native-speaker review
    format: 'ආකෘතිය',
    // needs native-speaker review
    vct: 'වර්ග හඳුන්වනය (vct)',
    // needs native-speaker review
    algorithm: 'අත්සන් ඇල්ගොරිතමය',
    // needs native-speaker review
    issuerKey: 'නිකුත්කරුගේ යතුරු අංකය',
    // needs native-speaker review
    walletKey: 'පසුම්බියේ යතුරු අංකය',
    // needs native-speaker review
    issuerId: 'අක්තපත්‍ර නිකුත්කරුගේ හඳුන්වනය',
    // needs native-speaker review
    receivedOn: 'ලැබුණු දිනය',
    // needs native-speaker review
    schemaVersion: 'ආකෘති අනුවාදය',
    // needs native-speaker review
    statusAddress: 'තත්ත්ව ලිපිනය',
    // needs native-speaker review
    remove: 'අක්තපත්‍රය ඉවත් කරන්න',
    // needs native-speaker review
    removeTitle: 'මෙම අක්තපත්‍රය ඔබේ පසුම්බියෙන් ඉවත් කරන්නද?',
    // needs native-speaker review
    removeMessage:
      'ආයතනය එය තවදුරටත් වලංගු ලෙස සලකනු ඇත – ඔබට එය තවදුරටත් අවශ්‍ය නැත්නම් එය අවලංගු කරන ලෙස ඔවුන්ගෙන් ඉල්ලන්න.',
    // needs native-speaker review
    removed: 'අක්තපත්‍රය ඉවත් කළා',
  },
  sampleData: {
    notice: 'නියැදි දත්ත (සංවර්ධන අනුවාදයේ පමණි). සැබෑ අක්තපත්‍ර පසු අනුවාදයකින් ලැබේ.',
  },
  credentials: {
    title: 'මගේ අක්තපත්‍ර',
    detailTitle: 'අක්තපත්‍රය',
    // needs native-speaker review
    emptyTitle: 'ඔබේ පසුම්බිය හිස්ය',
    // needs native-speaker review
    emptyMessage: 'ආයතනයක් ඔබට අක්තපත්‍රයක් ලබා දෙන විට, එය මෙහි එක් කිරීමට එහි QR කේතය ස්කෑන් කරන්න.',
    // needs native-speaker review
    scanQr: 'QR කේතයක් ස්කෑන් කරන්න',
    // needs native-speaker review
    summary: '{{organisations}} වෙතින් {{credentials}}',
    // needs native-speaker review
    credentialCount_one: 'අක්තපත්‍ර {{count}} ක්',
    // needs native-speaker review
    credentialCount_other: 'අක්තපත්‍ර {{count}} ක්',
    // needs native-speaker review
    organisationCount_one: 'ආයතන {{count}} ක්',
    // needs native-speaker review
    organisationCount_other: 'ආයතන {{count}} ක්',
    // needs native-speaker review
    needsAttention: 'අවධානය අවශ්‍යයි',
    // needs native-speaker review
    loadFailed: 'ඔබේ අක්තපත්‍ර විවෘත කළ නොහැකි විය. කරුණාකර නැවත උත්සාහ කරන්න.',
    unreadable: {
      // needs native-speaker review
      title: 'මෙම අක්තපත්‍රය කියවිය නොහැක',
      // needs native-speaker review
      message: 'මෙම දුරකථනයේ ඇති එහි දත්ත හානි වී ඇත. එය ඉවත් කර නැවත නිකුත් කරන ලෙස ආයතනයෙන් ඉල්ලන්න.',
      // needs native-speaker review
      remove: 'ඉවත් කරන්න',
      // needs native-speaker review
      confirmTitle: 'මෙම අක්තපත්‍රය ඉවත් කරන්නද?',
      // needs native-speaker review
      confirmMessage: 'එය මෙම දුරකථනයෙන් මකා දැමේ. මෙය ආපසු හැරවිය නොහැක.',
      // needs native-speaker review
      removeFailed: 'අක්තපත්‍රය ඉවත් කළ නොහැකි විය. කරුණාකර නැවත උත්සාහ කරන්න.',
    },
    missing: {
      // needs native-speaker review
      title: 'මෙම අක්තපත්‍රය මෙම දුරකථනයේ නැත',
      // needs native-speaker review
      message: 'එය ඉවත් කර නැවත නිකුත් කරන ලෙස ආයතනයෙන් ඉල්ලන්න.',
      // needs native-speaker review
      confirmMessage:
        'එහි යතුර මෙම දුරකථනයෙන් මකා දැමෙන බැවින් එය තවදුරටත් භාවිත කළ නොහැක. මෙය ආපසු හැරවිය නොහැක.',
    },
    notFoundTitle: 'අක්තපත්‍රය හමු නොවීය',
    notFoundMessage: 'මෙම අක්තපත්‍රය ඔබගේ පසුම්බියේ නැත.',
    backToList: 'මගේ අක්තපත්‍ර වෙත ආපසු',
    fields: {
      issuer: 'නිකුත්කරු',
      type: 'වර්ගය',
      holder: 'හිමිකරු',
      expires: 'කල් ඉකුත් වන දිනය',
      status: 'තත්ත්වය',
    },
  },
  scan: {
    title: 'QR කේතයක් ස්කෑන් කරන්න',
    // needs native-speaker review
    instruction: 'ආයතනය ඔබට පෙන්වන QR කේතයට කැමරාව යොමු කරන්න.',
    // needs native-speaker review
    viewfinder: 'කැමරා දර්ශනය. QR කේතයකට යොමු කරන්න.',
    // needs native-speaker review
    torchOn: 'විදුලි පන්දම දල්වන්න',
    // needs native-speaker review
    torchOff: 'විදුලි පන්දම නිවන්න',
    // needs native-speaker review
    paste: 'දීමනා සබැඳිය අලවන්න',
    // needs native-speaker review
    again: 'නැවත ස්කෑන් කරන්න',
    // needs native-speaker review
    cameraFailed: 'කැමරාව ආරම්භ කළ නොහැකි විය.',
    permission: {
      // needs native-speaker review
      explainTitle: 'ස්කෑන් කිරීමට කැමරාව භාවිත කරන්න',
      // needs native-speaker review
      deniedTitle: 'කැමරාවට අවසර නැත',
      // needs native-speaker review
      blockedTitle: 'UniVault සඳහා කැමරාව අක්‍රිය කර ඇත',
      // needs native-speaker review
      why: 'UniVault කැමරාව භාවිත කරන්නේ ආයතනවල QR කේත ස්කෑන් කිරීමට පමණි. කිසිවක් පටිගත කරන්නේ හෝ සුරකින්නේ නැත.',
      // needs native-speaker review
      denied: 'කේතයක් ස්කෑන් කිරීමට කැමරාවට අවසර දෙන්න.',
      // needs native-speaker review
      blocked:
        'UniVault කැමරාව භාවිත කරන්නේ ආයතනවල QR කේත ස්කෑන් කිරීමට පමණි. කිසිවක් පටිගත කරන්නේ හෝ සුරකින්නේ නැත. කේතයක් ස්කෑන් කිරීමට ඔබේ දුරකථනයේ සැකසුම් තුළ කැමරාවට අවසර දෙන්න.',
      // needs native-speaker review
      continue: 'ඉදිරියට',
      // needs native-speaker review
      openSettings: 'සැකසුම් විවෘත කරන්න',
    },
    // needs native-speaker review
    problemTitle: 'මෙම කේතය භාවිත කළ නොහැක',
    problem: {
      // needs native-speaker review (changed on 2 Dec 2026)
      'not-univault':
        'මෙය UniVault කේතයක් නොවේ. UniVault සඳහා ආයතනය පෙන්වන QR කේතය ස්කෑන් කරන්න. UniVault කිසිවිටෙකත් QR කේතවල සබැඳි විවෘත නොකරයි.',
      // needs native-speaker review (new on 2 Dec 2026)
      duplicate: 'මෙම කේතය හානි වී ඇත: එහි කොටසක් දෙවරක් ඇත. ආයතනයෙන් නව එකක් ඉල්ලන්න.',
      // needs native-speaker review (new on 2 Dec 2026)
      'request-not-supported':
        'මෙම ඉල්ලීමට UniVault සහාය නොදක්වන බැවින් එය භාවිත නොකරයි. කිසිවක් බෙදා නොගත්තේය.',
      // needs native-speaker review
      malformed: 'මෙම අක්තපත්‍ර දීමනාව අසම්පූර්ණ හෝ හානි වී ඇත. ආයතනයෙන් නව එකක් ඉල්ලන්න.',
      // needs native-speaker review
      'unsupported-tx-code':
        'මෙම දීමනාවට එක් වරක් භාවිත කරන කේතයක් අවශ්‍යයි. UniVault එයට තවම සහාය නොදක්වයි.',
      // needs native-speaker review
      'unsupported-grant': 'මෙම ආයතනය UniVault තවම සහාය නොදක්වන පිවිසුම් ක්‍රමයක් භාවිත කරයි.',
      // needs native-speaker review
      'insecure-issuer': 'මෙම දීමනාවේ ලිපිනය ආරක්ෂිත නොවන බැවින් UniVault එය භාවිත නොකරයි.',
      // needs native-speaker review
      'too-large': 'මෙම කේතයේ දත්ත ප්‍රමාණය වැඩිය.',
      // needs native-speaker review
      'request-malformed': 'මෙම ඉල්ලීම අසම්පූර්ණ හෝ හානි වී ඇත. ආයතනයෙන් නව QR කේතයක් ඉල්ලන්න.',
      // needs native-speaker review
      'request-by-value':
        'මෙම ඉල්ලීම එවූයේ කවුරුන්දැයි UniVault හට පරීක්ෂා කළ නොහැකි බැවින් එය භාවිත නොකරයි. කිසිවක් බෙදා නොගත්තේය.',
      // needs native-speaker review
      'request-unsupported': 'මෙම ආයතනය UniVault සහාය නොදක්වන ආකාරයකින් හඳුන්වා දෙයි. කිසිවක් බෙදා නොගත්තේය.',
      // needs native-speaker review
      'request-insecure': 'මෙම ඉල්ලීමේ ලිපිනය ආරක්ෂිත නොවන බැවින් UniVault එය භාවිත නොකරයි.',
      // needs native-speaker review
      'fetch-failed': 'දීමනාව ලබා ගත නොහැකි විය. ඔබේ සම්බන්ධතාවය පරීක්ෂා කර නැවත ස්කෑන් කරන්න.',
    },
  },
  paste: {
    // needs native-speaker review
    title: 'දීමනා සබැඳිය අලවන්න',
    // needs native-speaker review
    label: 'දීමනා සබැඳිය',
    // needs native-speaker review
    hint: 'සබැඳිය openid-credential-offer:// හෝ openid4vp:// යන්නෙන් ආරම්භ වේ',
    // needs native-speaker review
    paste: 'අලවන්න',
    // needs native-speaker review
    empty: 'ඇලවීමට කිසිවක් නැත.',
    // needs native-speaker review
    submit: 'සබැඳිය පරීක්ෂා කරන්න',
    // needs native-speaker review
    clipboardCleared: 'ඔබේ ආරක්ෂාව සඳහා පිටපත් කළ සබැඳිය පසුරු පුවරුවෙන් ඉවත් කළා.',
  },
  offer: {
    // needs native-speaker review
    title: 'අක්තපත්‍ර දීමනාව',
    // needs native-speaker review
    from: 'දීමනාව ඉදිරිපත් කරන්නේ',
    // needs native-speaker review
    types: 'ඔබට ලැබෙන්නේ',
    // needs native-speaker review
    trust: 'ඔබ විශ්වාස කරන ආයතනවලින් පමණක් අක්තපත්‍ර පිළිගන්න.',
    // needs native-speaker review
    continue: 'ඉදිරියට',
    // needs native-speaker review
    noneTitle: 'පෙන්වීමට දීමනාවක් නැත',
    // needs native-speaker review
    noneMessage: 'දීමනාව තවදුරටත් මෙම දුරකථනයේ නැත. QR කේතය නැවත ස්කෑන් කරන්න.',
    // needs native-speaker review
    receiveTitle: 'අක්තපත්‍රය ලබා ගන්න',
    // needs native-speaker review
    backToScanner: 'ස්කෑනරය වෙත ආපසු',
  },
  // needs native-speaker review (every text of this block, 1 Dec 2026)
  // needs native-speaker review (new on 2 Dec 2026: the whole share section)
  share: {
    consentTitle: 'ඔබ බෙදා ගන්නා දේ පරීක්ෂා කරන්න',
    choose: 'අක්තපත්‍රයක් තෝරන්න',
    chooseOption: '{{issuer}} නිකුත් කළ {{type}}',
    from: '{{issuer}} නිකුත් කළ ඔබගේ {{type}} වෙතින්',
    // Selective disclosure, part 2 (Decision 047): needs native-speaker review (3 Dec 2026), from onlyThese to summary
    onlyThese: 'මෙම අක්තපත්‍රයේ අනෙක් විස්තර බෙදා නොගනු ලැබේ.',
    required: 'අනිවාර්යයි',
    optional: 'විකල්පයි',
    requiredSpoken: '{{label}}, {{value}}. අනිවාර්යයි, බෙදා ගනු ලැබේ.',
    optionalSpoken: '{{label}} බෙදා ගන්න (විකල්පයි)',
    optionalHint: 'අක්‍රිය නම්: එය බෙදා නොගනු ලැබේ.',
    optionalOff: 'අක්‍රියයි: බෙදා නොගනී',
    notInCredential: 'ඔබගේ අක්තපත්‍රයේ නැත',
    summary: 'ඉල්ලූ විස්තර {{requested}} න් {{shared}} ක් ඔබ බෙදා ගනී',
    loading: 'ඔබගේ අක්තපත්‍රය විවෘත කරමින්…',
    unreadable: 'මෙම අක්තපත්‍රය කියවිය නොහැකි විය. කිසිවක් බෙදා නොගත්තේය.',
    share: 'බෙදා ගන්න',
    back: 'ආපසු',
    // needs native-speaker review (Decision 048)
    authPrompt_one: '{{verifier}} සමඟ විස්තර {{count}}ක් බෙදා ගන්න',
    authPrompt_other: '{{verifier}} සමඟ විස්තර {{count}}ක් බෙදා ගන්න',
    authCancelled: 'බෙදා නොගත්තා. ඔබ බව තහවුරු නොකළ නිසා කිසිවක් යැව්වේ නැත.',
    authLockedOut:
      'බෙදා නොගත්තා: වැරදි PIN අංක ඕනෑවට වඩා. කිසිවක් යැව්වේ නැත. රැඳී සිටීම අවසන් වූ පසු නැවත උත්සාහ කරන්න.',
    authExpired: 'ඔබ තහවුරු කරමින් සිටියදී මෙම ඉල්ලීම අවසන් විය. කිසිවක් යැව්වේ නැත.',
    authNoPin: 'බෙදා නොගත්තා: ඔබේ PIN අංකය පරීක්ෂා කළ නොහැකි විය. කිසිවක් යැව්වේ නැත.',
    reenableTitle: 'ජෛවමිතික අගුළු හැරීම අක්‍රිය කෙරිණි',
    reenableBody:
      'ඔබේ දුරකථනයේ ජෛවමිතික දත්ත වෙනස් වූ නිසා UniVault ජෛවමිතික අගුළු හැරීම අක්‍රිය කර ඔබේ PIN අංකය ඉල්ලුවේය. ආරක්ෂක සැකසීම් තුළ ඔබට එය නැවත සක්‍රිය කළ හැක.',
    reenableAction: 'ආරක්ෂක සැකසීම් විවෘත කරන්න',
    noLongerValid: 'මෙම අක්තපත්‍රය තවදුරටත් වලංගු නොවේ. වෙනත් එකක් තෝරන්න.', // needs native-speaker review,
    sending: 'බෙදා ගනිමින්…',
    sharedTitle: '{{verifier}} සමඟ බෙදා ගත්තා',
    sharedBody: 'ඔබ දුටු විස්තර පමණක් බෙදා ගත්තා.',
    // needs native-speaker review (Decision 049)
    acceptedTitle: '{{verifier}} විසින් පිළිගන්නා ලදී',
    acceptedBody: 'ඔබ දුටු විස්තර පමණක් බෙදා ගත් අතර {{verifier}} ඒවා පිළිගත්තේය.',
    rejectedTitle: '{{verifier}} විසින් පිළිගනු නොලැබීය',
    rejectedMessage: 'මෙය වැරදි යැයි ඔබ සිතන්නේ නම් සත්‍යාපකයා අමතන්න.',
    done: 'අවසන්',
    refusedTitle: 'මෙම ඉල්ලීම කල් ඉකුත් වී හෝ තවදුරටත් වලංගු නොවේ',
    refusedMessage: 'කිසිවක් බෙදා නොගත්තේය. නව QR කේතයක් සඳහා ආයතනයෙන් විමසන්න.',
    notSentTitle: 'සත්‍යාපකයා වෙත ළඟා විය නොහැකි විය',
    notSentMessage: 'කිසිවක් බෙදා නොගත්තේය. ඔබගේ සම්බන්ධතාවය පරීක්ෂා කර QR කේතය නැවත ස්කෑන් කරන්න.',
    // needs native-speaker review (3 Dec 2026)
    mismatchTitle: 'මෙම විස්තර එකට බෙදා ගත නොහැක',
    mismatchMessage: 'කිසිවක් බෙදා නොගත්තේය. QR කේතය නැවත ස්කෑන් කර බෙදා ගත යුතු දේ තෝරන්න.',
    unknownTitle: 'බෙදා ගැනීමේ තත්ත්වය නොදනී',
    unknownMessage:
      '{{verifier}} ඔබගේ විස්තර ලැබුණාදැයි අපට තහවුරු කළ නොහැකි විය. එය ලැබුණාදැයි ආයතනයෙන් විමසන්න.',
  },
  /** Same words as holderPurpose in claims-validation/src/templates.ts (test/purpose.test.ts). */
  purposes: {
    // needs native-speaker review (3 Dec 2026)
    'employment-verification': { v1: 'ඔබගේ රැකියා විස්තර තහවුරු කරන්න' },
    // needs native-speaker review (3 Dec 2026)
    'kyc-verification': {
      v1: 'ඔබගේ අනන්‍යතාව තහවුරු කරන්න',
      v2: 'ඔබගේ අනන්‍යතාව තහවුරු කරන්න',
    },
    // needs native-speaker review (3 Dec 2026)
    'age-verification': { v1: 'ඔබ වයස අවුරුදු 18 හෝ ඊට වැඩි බව තහවුරු කරන්න' },
  },
  request: {
    crashTitle: 'යම් දෙයක් වැරදී ඇත', // needs native-speaker review,
    crashMessage: 'කිසිවක් බෙදා නොගත්තේය. ඔබට තවමත් බෙදා ගැනීමට අවශ්‍ය නම් QR කේතය නැවත ස්කෑන් කරන්න.', // needs native-speaker review,
    title: 'සත්‍යාපන ඉල්ලීම',
    checking: 'ඉල්ලන්නේ කවුරුන්දැයි පරීක්ෂා කරමින්…',
    asksFor: 'ඉල්ලන්නේ: {{type}}',
    noClaims: 'අක්තපත්‍රයේ සැමවිටම පෙනෙන දේ පමණි.',
    required: 'අනිවාර්යයි',
    optional: 'විකල්පයි',
    issuerShown: 'අක්තපත්‍රය නිකුත් කළ ආයතනය ද සැමවිටම පෙන්වයි.',
    yours: 'ඔබගේ අක්තපත්‍ර',
    noMatch: 'මෙම ඉල්ලීමට ගැළපෙන අක්තපත්‍රයක් ඔබ සතුව නැත.',
    unusable: 'ඔබගේ ගැළපෙන අක්තපත්‍රය තවදුරටත් වලංගු නොවන බැවින් එය භාවිත කළ නොහැක.',
    vaultFailed: 'ඔබගේ අක්තපත්‍ර කියවිය නොහැකි විය. කිසිවක් බෙදා නොගත්තේය.',
    timeLeft: 'ඉතිරි කාලය: {{time}}',
    minutesLeft_one: 'මිනිත්තු {{count}} ක් ඉතිරියි',
    minutesLeft_other: 'මිනිත්තු {{count}} ක් ඉතිරියි',
    expired: 'මෙම ඉල්ලීම කල් ඉකුත් වී ඇත. ආයතනයෙන් නව QR කේතයක් ඉල්ලන්න.',
    // needs native-speaker review (3 Dec 2026)
    purposeTitle: 'අරමුණ',
    // needs native-speaker review (3 Dec 2026)
    purposeUnknown: 'අරමුණ සඳහන් කර නැත',
    // needs native-speaker review (3 Dec 2026)
    purposeUnknownHint: 'මෙය කුමක් සඳහාදැයි ආයතනය සඳහන් කර නැත. ඔබට තවමත් ප්‍රතික්ෂේප කළ හැක.',
    // needs native-speaker review (3 Dec 2026)
    purposeHint: 'මෙය ආයතනය විසින් නොව, මෙවැනි ඉල්ලීම් සඳහා UniVault විසින් සකසා ඇත.',
    // needs native-speaker review (3 Dec 2026)
    fieldsTitle: 'ඉල්ලන විස්තර',
    continue: 'ඉදිරියට',
    decline: 'ප්‍රතික්ෂේප කරන්න',
    declined: 'ප්‍රතික්ෂේප කරන ලදී. කිසිවක් බෙදා නොගත්තේය.',
    noneTitle: 'පෙන්වීමට ඉල්ලීමක් නැත',
    noneMessage: 'ඉල්ලීම තවදුරටත් මෙම දුරකථනයේ තබා නැත. QR කේතය නැවත ස්කෑන් කරන්න.',
    ended: {
      title: 'මෙම ඉල්ලීම තවදුරටත් නොමැත',
      message: 'එය කල් ඉකුත් වී, අවලංගු කර හෝ දැනටමත් භාවිත කර ඇත. ආයතනයෙන් නව QR කේතයක් ඉල්ලන්න.',
    },
    unsupported: {
      title: 'UniVault හට මෙම ඉල්ලීමට පිළිතුරු දිය නොහැක',
      message: 'එය UniVault සහාය නොදක්වන ආකාරයකින් ඉල්ලයි. කිසිවක් බෙදා නොගත්තේය.',
    },
    notConfigured: {
      title: 'UniVault හට මෙම ඉල්ලීම පරීක්ෂා කළ නොහැක',
      message: 'මෙම UniVault පිටපත ඉල්ලීම් පරීක්ෂා කිරීමට සකසා නැත. කිසිවක් බෙදා නොගත්තේය.',
    },
    /** Development builds only (no address, key or value). */
    details: {
      title: 'විස්තර',
      devOnly: 'සංවර්ධකයින් සඳහා. නිකුත් කළ අනුවාදවල නොපෙන්වයි.',
      check: 'අසාර්ථක වූ පරීක්ෂාව: {{check}}',
    },
  },
  /** The receive flow (app/(tabs)/scan/receive.tsx). */
  receive: {
    // needs native-speaker review
    loading: 'ආයතනයෙන් විස්තර ලබා ගනිමින්…',
    // needs native-speaker review
    contains: 'මෙම අක්තපත්‍රයේ අඩංගු වන්නේ:',
    // needs native-speaker review
    choice: 'අක්තපත්‍රය පෙන්වන සෑම විටම මේවායින් බෙදා ගන්නේ මොනවාදැයි ඔබ තීරණය කරයි.',
    // needs native-speaker review
    accept: 'පිළිගන්න',
    // needs native-speaker review
    decline: 'ප්‍රතික්ෂේප කරන්න',
    // needs native-speaker review
    authReason: 'අක්තපත්‍රය පිළිගන්න',
    // needs native-speaker review
    working: 'ඔබේ අක්තපත්‍රය එක් කරමින්…',
    // needs native-speaker review
    added: 'අක්තපත්‍රය එක් කළා',
    // needs native-speaker review
    addedBody: '{{issuer}} වෙතින් {{type}}',
    // needs native-speaker review
    view: 'අක්තපත්‍රය බලන්න',
    // needs native-speaker review
    done: 'හරි',
    // needs native-speaker review
    errorTitle: 'අක්තපත්‍රය එක් කළේ නැත',
    problem: {
      // needs native-speaker review
      used: 'මෙම QR කේතය කල් ඉකුත් වී ඇත, නැතහොත් දැනටමත් භාවිත කර ඇත. ආයතනයෙන් නව කේතයක් ඉල්ලන්න.',
      // needs native-speaker review
      network: 'ආයතනය හා සම්බන්ධ විය නොහැකි විය. ඔබේ සම්බන්ධතාව පරීක්ෂා කර නැවත උත්සාහ කරන්න.',
      // needs native-speaker review
      lost: 'QR කේතය භාවිත කිරීමෙන් පසු සම්බන්ධතාව බිඳුණි, එබැවින් එය නැවත භාවිත කළ නොහැක. ආයතනයෙන් නව QR කේතයක් ඉල්ලන්න. ඔවුන්ට අක්තපත්‍රය නැවත නිකුත් කිරීමට සිදු විය හැක.',
      // needs native-speaker review
      failed:
        'ආයතනය අක්තපත්‍රය නිකුත් කළේ නැත. ඔබේ දුරකථනයේ දිනය සහ වේලාව නිවැරදිදැයි පරීක්ෂා කර, ආයතනයෙන් නව QR කේතයක් ඉල්ලන්න.',
      // needs native-speaker review
      unverified: 'මෙම අක්තපත්‍රය සත්‍යාපනය කළ නොහැකි විය, එබැවින් එය සුරැකුවේ නැත.',
      // needs native-speaker review
      'not-saved': 'අක්තපත්‍රය මෙම දුරකථනයේ සුරැකිය නොහැකි විය. එය නැවත නිකුත් කරන ලෙස ආයතනයෙන් ඉල්ලන්න.',
      // needs native-speaker review
      unsupported: 'UniVault හට මෙම අක්තපත්‍රය ලබා ගත නොහැක. කිසිවක් එක් කළේ නැත.',
      // needs native-speaker review
      interrupted:
        'අක්තපත්‍රය එක් කිරීමට පෙර පසුම්බිය අගුළු වැටුණි, එබැවින් කිසිවක් සුරැකුවේ නැත. ආයතනයෙන් නව QR කේතයක් ඉල්ලන්න.',
    },
  },
  /** A credential's claims. Groups and options: the same words as the issuer portal (a test compares). */
  claims: {
    // needs native-speaker review
    always: 'සැමවිටම පෙනෙන',
    // needs native-speaker review
    issued: 'නිකුත් කළ දිනය',
    // needs native-speaker review
    youChoose: 'බෙදා ගන්නේ කුමක්දැයි ඔබ තීරණය කරයි',
    // needs native-speaker review
    yes: 'ඔව්',
    // needs native-speaker review
    no: 'නැත',
    // needs native-speaker review
    photo: 'ඡායාරූපය ඇතුළත්',
    labels: {
      // needs native-speaker review
      employee_id: 'සේවක අංකය',
      // needs native-speaker review
      full_name: 'සම්පූර්ණ නම',
      // needs native-speaker review
      nic_number: 'ජාතික හැඳුනුම්පත් අංකය',
      // needs native-speaker review
      designation: 'තනතුර',
      // needs native-speaker review
      department: 'දෙපාර්තමේන්තුව',
      // needs native-speaker review
      employment_type: 'රැකියා වර්ගය',
      // needs native-speaker review
      date_of_joining: 'සේවයට බැඳුණු දිනය',
      // needs native-speaker review
      work_location: 'සේවා ස්ථානය',
      // needs native-speaker review
      work_email: 'කාර්යාල විද්‍යුත් තැපෑල',
      // needs native-speaker review
      work_phone: 'කාර්යාල දුරකථන අංකය',
      // needs native-speaker review
      portrait: 'ඡායාරූපය',
      // needs native-speaker review
      id_document_type: 'හැඳුනුම් ලේඛන වර්ගය',
      // needs native-speaker review
      id_document_number: 'හැඳුනුම් ලේඛන අංකය',
      // needs native-speaker review
      id_document_expiry: 'හැඳුනුම් ලේඛනය කල් ඉකුත් වන දිනය',
      // needs native-speaker review
      date_of_birth: 'උපන් දිනය',
      // needs native-speaker review
      age_over_18: 'වයස අවුරුදු 18ට වැඩි',
      // needs native-speaker review
      nationality: 'ජාතිකත්වය',
      // needs native-speaker review
      permanent_address: 'ස්ථිර ලිපිනය',
      // needs native-speaker review
      residential_address: 'පදිංචි ලිපිනය',
      // needs native-speaker review
      residence_proof_type: 'පදිංචි ලිපිනයේ සාක්ෂිය',
      // needs native-speaker review
      mobile_number: 'ජංගම දුරකථන අංකය',
      // needs native-speaker review
      email: 'විද්‍යුත් තැපෑල',
      // needs native-speaker review
      occupation: 'රැකියාව',
      // needs native-speaker review
      employer_name: 'සේවා යෝජකයා',
      // needs native-speaker review
      public_position: 'දරන රාජ්‍ය තනතුර',
      // needs native-speaker review
      kyc_verification_date: 'KYC තහවුරු කළ දිනය',
    },
    // needs native-speaker review
    sriLanka: 'ශ්‍රී ලංකාව',
    groups: {
      personal: 'පුද්ගලික විස්තර',
      employment: 'රැකියා විස්තර',
      contact: 'සම්බන්ධතා විස්තර',
      identity: 'හැඳුනුම් ලේඛනය',
      permanentAddress: 'ස්ථිර ලිපිනය',
      residentialAddress: 'පදිංචි ලිපිනය',
      // needs native-speaker review
      other: 'වෙනත් විස්තර',
    },
    options: {
      employment_type: {
        permanent: 'ස්ථිර',
        contract: 'කොන්ත්‍රාත්',
        probationary: 'පරිවාස',
      },
      id_document_type: {
        nic: 'ජාතික හැඳුනුම්පත (NIC)',
        passport: 'ගමන් බලපත්‍රය',
        driving_licence: 'රියදුරු බලපත්‍රය',
      },
      residence_proof_type: {
        electricity_bill: 'විදුලි බිල',
        water_bill: 'ජල බිල',
        fixed_line_telephone_bill: 'ස්ථාවර දුරකථන බිල',
        other_reliable_proof: 'වෙනත් විශ්වාසදායක සාක්ෂියක්',
      },
      district: {
        Ampara: 'අම්පාර',
        Anuradhapura: 'අනුරාධපුරය',
        Badulla: 'බදුල්ල',
        Batticaloa: 'මඩකලපුව',
        Colombo: 'කොළඹ',
        Galle: 'ගාල්ල',
        Gampaha: 'ගම්පහ',
        Hambantota: 'හම්බන්තොට',
        Jaffna: 'යාපනය',
        Kalutara: 'කළුතර',
        Kandy: 'මහනුවර',
        Kegalle: 'කෑගල්ල',
        Kilinochchi: 'කිලිනොච්චිය',
        Kurunegala: 'කුරුණෑගල',
        Mannar: 'මන්නාරම',
        Matale: 'මාතලේ',
        Matara: 'මාතර',
        Monaragala: 'මොණරාගල',
        Mullaitivu: 'මුලතිව්',
        'Nuwara Eliya': 'නුවරඑළිය',
        Polonnaruwa: 'පොළොන්නරුව',
        Puttalam: 'පුත්තලම',
        Ratnapura: 'රත්නපුරය',
        Trincomalee: 'ත්‍රිකුණාමලය',
        Vavuniya: 'වවුනියාව',
      },
    },
  },
  history: {
    title: 'ඉතිහාසය',
    detailTitle: 'ක්‍රියාකාරකම',
    emptyTitle: 'තවම ක්‍රියාකාරකම් නැත',
    // needs native-speaker review (Decision 090)
    emptyMessage:
      'ආයතනයක් ඔබගේ අක්තපත්‍ර ඉල්ලූ විට එය මෙහි දිස්වේ: ඉල්ලූයේ කවුද, ඇයි, සහ ඔබ බෙදා ගත්තාද, ප්‍රතික්ෂේප කළාද, නැතහොත් එය යවා නොගියාද යන්න. තබා ගන්නේ විස්තරවල නම් පමණි, ඒවායේ අගයන් කිසිවිටෙකත් නොවේ. ඔබගේ ඉතිහාසය මෙම දුරකථනයේම පවතී.',
    kinds: {
      received: 'අක්තපත්‍රයක් ලැබිණි',
      shared: 'අක්තපත්‍රයක් බෙදා ගන්නා ලදී',
      recovery: 'අක්තපත්‍රයක් ප්‍රතිසාධනය කළා', // needs native-speaker review (Decision 091)
    },
    entrySubtitle: '{{party}} · {{date}}',
    // needs native-speaker review
    statusChange: 'තත්ත්වය වෙනස් විය: {{status}}',
    changeSubtitle: '{{type}} · {{organisation}} · {{time}}',
    // needs native-speaker review (Decision 090)
    statusChangesTitle: 'අක්තපත්‍ර තත්ත්ව වෙනස්වීම්',
    // needs native-speaker review
    loadFailed: 'ඔබේ ඉතිහාසය විවෘත කළ නොහැකි විය. කරුණාකර නැවත උත්සාහ කරන්න.',
    // needs native-speaker review
    viewCredential: 'අක්තපත්‍රය බලන්න',
    // needs native-speaker review (Decision 090): today … detail
    today: 'අද',
    yesterday: 'ඊයේ',
    onThisPhone:
      'ඔබගේ ඉතිහාසය මෙම දුරකථනයේම පවතින අතර කිසිවිටෙකත් කොතැනකටවත් යවනු නොලැබේ. තබා ගන්නේ විස්තරවල නම් පමණි, ඒවායේ අගයන් නොවේ.',
    settingsLink: 'ඉතිහාස සැකසුම්',
    search: {
      label: 'සත්‍යාපකයාගේ නමින් සොයන්න',
      placeholder: 'සත්‍යාපකයා සොයන්න',
    },
    filters: {
      result: 'ප්‍රතිඵලය',
      credential: 'අක්තපත්‍රය',
      all: 'සියල්ල',
      clear: 'සෙවීම සහ පෙරහන් ඉවත් කරන්න',
      noMatchTitle: 'ගැළපෙන සටහන් නැත',
      noMatchMessage: 'වෙනත් සෙවීමක් හෝ පෙරහනක් උත්සාහ කරන්න.',
    },
    badges: {
      accepted: 'පිළිගත්තා',
      not_accepted: 'පිළිගත්තේ නැත',
      delivered: 'ලැබුණි',
      unconfirmed: 'තහවුරු නොවීය',
      declined: 'ඔබ ප්‍රතික්ෂේප කළා',
      not_sent: 'යවා නැත',
      restored: 'ප්‍රතිසාධනය කළා', // needs native-speaker review (Decision 091)
    },
    row: {
      subtitle: '{{type}} · {{time}}',
      verified: 'UniVault විසින් තහවුරු කර ඇත',
    },
    detail: {
      verifierTitle: 'ඉල්ලූයේ කවුද',
      organisationTitle: 'ආයතනය', // needs native-speaker review (Decision 091)
      snapshotHint: 'එවකට UniVault පෙන්වූ ආකාරයට.',
      name: 'නම',
      legalName: 'නීත්‍යානුකූල නම',
      domain: 'වෙබ් අඩවිය',
      verifiedStatus: 'අනන්‍යතාවය',
      verified: {
        verified: 'UniVault විසින් තහවුරු කර ඇත',
        unverified: 'UniVault විසින් තහවුරු කර නැත',
        unknown: 'සටහන් කර නැත',
      },
      purposeTitle: 'අරමුණ',
      purposeUnknown: 'අරමුණ සපයා නැත',
      credential: 'අක්තපත්‍රය',
      issuer: 'නිකුත් කළේ',
      when: 'දිනය සහ වේලාව',
      time: '{{time}} (+05:30)',
      sharedTitle: 'ඔබ බෙදා ගත්තේ',
      sharedNone: 'කිසිවක් බෙදා නොගත්තේය.',
      withheldTitle: 'බෙදා නොගත් (විකල්ප)',
      withheldNone: 'නැත: ඉල්ලූ සියලු විකල්ප විස්තර ඔබ බෙදා ගත්තා.',
      resultTitle: 'ප්‍රතිඵලය',
      explain: {
        accepted: 'සත්‍යාපකයාට ඔබගේ විස්තර ලැබුණු අතර ඒවා පිළිගත්තා.',
        not_accepted:
          'සත්‍යාපකයාට ඔබගේ විස්තර ලැබුණු නමුත් ඒවා පිළිගත්තේ නැත. මෙය වැරදි යැයි ඔබ සිතන්නේ නම් සත්‍යාපකයා අමතන්න.',
        delivered: 'සත්‍යාපකයාට එය ලැබුණි; ප්‍රතිඵලය වාර්තා කළේ නැත.',
        unconfirmed:
          'එය යැවූ නමුත් පිළිතුරක් ලැබුණේ නැත, එබැවින් එය ලැබුණාද නැද්ද යන්න නොදනී. දැනගත යුතු නම් සත්‍යාපකයාගෙන් අසන්න.',
        declined: 'ඔබ මෙම ඉල්ලීම ප්‍රතික්ෂේප කළා. කිසිවක් බෙදා නොගත්තේය.',
        not_sent: 'කිසිවක් බෙදා නොගත්තේය.',
        // needs native-speaker review (Decision 091)
        restored:
          'ඔබේ නැති වූ දුරකථනයෙන් ප්‍රතිසාධනය කළා: මෙම පසුම්බියට තමන්ගේම නව යතුරක් සහිත නව පිටපතක් ලැබුණි. පැරණි පිටපත අක්‍රිය කළා.',
      },
      reasonLabel: 'එය නොයැවූයේ ඇයි',
      reasons: {
        auth_cancelled: 'ඔබ තහවුරු කිරීම (ඇඟිලි සලකුණ, මුහුණ හෝ PIN) අවලංගු කළා.',
        auth_failed: 'තහවුරු කිරීම (ඇඟිලි සලකුණ, මුහුණ හෝ PIN) සාර්ථක වූයේ නැත.',
        network: 'අන්තර්ජාල සම්බන්ධතාවයක් තිබුණේ නැත.',
        request_expired: 'ඉල්ලීම කල් ඉකුත් වී හෝ තවදුරටත් වලංගු නොවීය.',
        credential_invalid: 'මෙම ඉල්ලීම සඳහා අක්තපත්‍රය තවදුරටත් භාවිත කළ නොහැකි විය.',
        app_locked: 'යැවීමට පෙර යෙදුම අගුළු වැටුණි.',
        other: 'මෙම දුරකථනයේ යම් දෝෂයක් ඇති විය.',
      },
      referenceLabel: 'යොමු අංකය',
      referenceHint: 'ඔබ සත්‍යාපකයා අමතන්නේ නම් මෙය සඳහන් කරන්න.',
      notRecorded: 'සටහන් කර නැත',
      viewCredential: 'මෙම අක්තපත්‍රය බලන්න',
      viewCredentialHint: 'එහි වත්මන් අන්තර්ගතය පෙන්වයි, එය ඉන් පසු වෙනස් වී තිබිය හැක.',
      delete: 'සටහන මකන්න',
      deleteTitle: 'මෙම සටහන මකන්නද?',
      deleteMessage: 'එය මෙම දුරකථනයේ ඔබගේ ඉතිහාසයෙන් ඉවත් වේ. මෙය අහෝසි කළ නොහැක.',
      deleted: 'සටහන මකා දැමුණි',
      deleteFailed: 'සටහන මකා දැමිය නොහැකි විය. කරුණාකර නැවත උත්සාහ කරන්න.',
      namesOnly: 'මෙහි තබා ගන්නේ විස්තරවල නම් පමණි, ඒවායේ අගයන් කිසිවිටෙකත් නොවේ. මෙම සටහන මෙම දුරකථනයේම පවතී.',
    },
    detailPlaceholder: 'බෙදා ගත් දේ සහ කා සමඟද යන්න නිවැරදිව මෙහි දිස්වේ.',
    notFoundTitle: 'ක්‍රියාකාරකම හමු නොවීය',
    notFoundMessage: 'මෙම සටහන ඔබගේ ඉතිහාසයේ නැත.',
    backToList: 'ඉතිහාසය වෙත ආපසු',
    fields: {
      with: 'කා සමඟද',
      when: 'කවදාද',
      credential: 'අක්තපත්‍රය',
      // needs native-speaker review
      organisation: 'ආයතනය',
      // needs native-speaker review
      status: 'නව තත්ත්වය',
      // needs native-speaker review
      noticed: 'දැනගත් වේලාව',
    },
  },
  // needs native-speaker review (Decision 090): the whole section
  historySettings: {
    title: 'ඉතිහාසය',
    hint: 'ඔබගේ අක්තපත්‍ර ඉල්ලූයේ කවුද සහ ඔබ බෙදා ගත්, ප්‍රතික්ෂේප කළ හෝ නොයැවූ දේ ඔබගේ ඉතිහාසයේ දැක්වේ. එය මෙම දුරකථනයේම පවතින අතර කිසිවිටෙකත් කොතැනකටවත් යවනු නොලැබේ.',
    retentionTitle: 'ඉතිහාසය තබා ගන්නා කාලය',
    retentionHint: 'ඔබ යෙදුම අගුළු හරින සෑම විටම පැරණි සටහන් ස්වයංක්‍රීයව මකා දැමේ.',
    options: {
      '3m': 'මාස 3',
      '6m': 'මාස 6',
      '12m': 'මාස 12',
      forever: 'සදහටම තබා ගන්න',
    },
    saved: 'සුරකින ලදී',
    notSaved: 'සුරැකිය නොහැකි විය. කරුණාකර නැවත උත්සාහ කරන්න.',
    loadFailed: 'ඉතිහාස සැකසුම් විවෘත කළ නොහැකි විය. කරුණාකර නැවත උත්සාහ කරන්න.',
    clearAll: 'සියලු ඉතිහාසය මකන්න',
    clearTitle: 'සියලු ඉතිහාසය මකන්නද?',
    clearMessage:
      'අක්තපත්‍ර තත්ත්ව වෙනස්වීම් ද ඇතුළුව, මෙම දුරකථනයේ ඔබගේ ඉතිහාසයේ සියලු සටහන් මකා දැමේ. ඔබගේ අක්තපත්‍රවලට බලපෑමක් නැත. මෙය අහෝසි කළ නොහැක.',
    clearConfirm: 'සියල්ල මකන්න',
    cleared: 'ඉතිහාසය මකා දැමුණි',
    clearFailed: 'ඉතිහාසය මකා දැමිය නොහැකි විය. කරුණාකර නැවත උත්සාහ කරන්න.',
  },
  sync: {
    toast: {
      // needs native-speaker review
      revoked: '{{organisation}} වෙතින් ලැබුණු ඔබේ {{type}} අවලංගු කර ඇත',
      // needs native-speaker review
      replaced: '{{organisation}} වෙතින් ලැබුණු ඔබේ {{type}} නව අනුවාදයකින් ප්‍රතිස්ථාපනය කර ඇත',
    },
    // needs native-speaker review
    failed: 'තත්ත්වය පරීක්ෂා කළ නොහැකි විය. අවසන් වරට දැනගත් තත්ත්වය පෙන්වයි.',
    // needs native-speaker review
    view: 'බලන්න',
    // needs native-speaker review
    viewHistory: 'ඉතිහාසය බලන්න',
    // needs native-speaker review
    dismiss: 'ඉවත් කරන්න',
    banner: {
      // needs native-speaker review
      text: 'ඔබ අවසන් වරට භාවිත කළ පසු: {{changes}}',
      // needs native-speaker review
      revoked_one: 'අක්තපත්‍ර {{count}}ක් අවලංගු කර ඇත',
      // needs native-speaker review
      revoked_other: 'අක්තපත්‍ර {{count}}ක් අවලංගු කර ඇත',
      // needs native-speaker review
      replaced_one: 'අක්තපත්‍ර {{count}}ක් නව අනුවාදයකින් ප්‍රතිස්ථාපනය කර ඇත',
      // needs native-speaker review
      replaced_other: 'අක්තපත්‍ර {{count}}ක් නව අනුවාදයකින් ප්‍රතිස්ථාපනය කර ඇත',
    },
  },
  // needs native-speaker review (Decision 091)
  recovery: {
    title: 'නැති වූ දුරකථනයකින් ප්‍රතිසාධනය',
    explain: {
      title: 'ඔබේ අක්තපත්‍ර නැවත ලබා ගන්න',
      body: 'අක්තපත්‍ර කිසි විටෙක දුරකථනයෙන් පිට නොවන නිසා, ඒවා පැරණි දුරකථනයෙන් පිටපත් කළ නොහැක. ඒ වෙනුවට, ඒවා නිකුත් කළ සෑම ආයතනයක්ම ඔබට මෙහි නව පිටපතක් ලබා දෙයි.',
      step1: 'මෙම පසුම්බිය ප්‍රතිසාධන කේතයක් සාදයි. එයට ලැබෙන පිළිතුරු කියවිය හැක්කේ මෙම දුරකථනයට පමණි.',
      step2: 'කේතය සෑම ආයතනයකටම දී, ඔවුන් ඉල්ලන පරිදි ඔබ කවුදැයි ඔප්පු කරන්න.',
      step3: 'ඔවුන් අනුමත කළ විට, පැරණි දුරකථනයේ පිටපත අක්‍රිය වී නව එකක් මෙහි ඔබ එනතුරු රැඳේ.',
      step4: 'ඔබ ඔබේ PIN අංකයෙන් හෝ ඇඟිලි සලකුණෙන් වරක් තහවුරු කළ විට, අක්තපත්‍ර මෙම පසුම්බියට එකතු වේ.',
      privacy: 'කේතයේ නමක් හෝ පුද්ගලික විස්තරයක් නැත. UniVault කරන්නේ ආයතනවල පිළිතුරු මෙම දුරකථනයට ලබා දීම පමණි.',
    },
    start: 'ප්‍රතිසාධන කේතයක් සාදන්න',
    authReason: 'ප්‍රතිසාධන කේතයක් සාදන්න',
    restoreReason: 'ප්‍රතිසාධනය කළ අක්තපත්‍ර එකතු කරන්න',
    authFailed: {
      cancelled: 'සිදු නොවීය: ඔබ අවලංගු කළා.',
      'locked-out': 'සිදු නොවීය: වැරදි PIN අංක වැඩියි. රැඳී සිට නැවත උත්සාහ කරන්න.',
      'no-pin': 'සිදු නොවීය: පළමුව මෙම පසුම්බිය සඳහා PIN අංකයක් සකසන්න.',
    },
    offlineStart: 'ඔබ නොබැඳිව සිටී. ප්‍රතිසාධන කේතයක් සෑදීමට අන්තර්ජාලයට සම්බන්ධ වන්න.',
    problems: {
      'not-configured': 'මෙම පසුම්බිය UniVault වෙත සම්බන්ධ කර නැත. කරුණාකර සහාය අමතන්න.',
      network: 'UniVault වෙත ළඟා විය නොහැකි විය. ඔබේ සම්බන්ධතාව පරීක්ෂා කර නැවත උත්සාහ කරන්න.',
      'not-found': 'ප්‍රතිසාධන ඉල්ලීම තවදුරටත් නොපවතී.',
      failed: 'යමක් වැරදුණා. කරුණාකර නැවත උත්සාහ කරන්න.',
    },
    loadFailed: 'ඔබේ ප්‍රතිසාධන ඉල්ලීම විවෘත කළ නොහැකි විය. කරුණාකර නැවත උත්සාහ කරන්න.',
    codeTitle: 'ඔබේ ප්‍රතිසාධන කේතය',
    codeSpoken: 'ප්‍රතිසාධන කේතය: {{code}}',
    copy: 'කේතය පිටපත් කරන්න',
    copied: 'ප්‍රතිසාධන කේතය පිටපත් කළා',
    notCopied: 'කේතය පිටපත් කළ නොහැකි විය',
    qrLabel: 'ආයතනයට ස්කෑන් කිරීම සඳහා ඔබේ ප්‍රතිසාධන කේතයේ QR කේතය',
    giveCode: 'ඔබට අක්තපත්‍රයක් නිකුත් කළ සෑම ආයතනයකටම මෙම කේතය දෙන්න.',
    expires: 'කේතය {{date}} දක්වා ක්‍රියා කරයි.',
    itemsTitle: 'ඔබේ ආයතන',
    noItems: 'තවම කිසිදු ආයතනයක් ඔබේ කේතයෙන් සිද්ධියක් විවෘත කර නැත. නැවත පරීක්ෂා කිරීමට පහළට අදින්න.',
    noItemsEnded: 'කිසිදු ආයතනයක් මෙම කේතය භාවිත කළේ නැත.',
    checking: 'පරීක්ෂා කරමින්…',
    lastChecked: 'අවසන් වරට පරීක්ෂා කළේ {{when}}. නැවත පරීක්ෂා කිරීමට පහළට අදින්න.',
    pullHint: 'නැවත පරීක්ෂා කිරීමට පහළට අදින්න.',
    never: 'කිසි විටෙක නැත',
    checkFailed:
      'යාවත්කාලීන කිරීම් පරීක්ෂා කළ නොහැකි විය (අවසන් පරීක්ෂාව: {{when}}). ඔබ දකින දේ යල් පැන ගොස් තිබිය හැක.',
    itemStates: {
      opened: 'අනුමැතිය එනතුරු',
      approved: 'අනුමත කළා',
      ready: 'ප්‍රතිසාධනයට සූදානම්',
      working: 'ප්‍රතිසාධනය කරමින්…',
      failed: 'ප්‍රතිසාධනය නොවීය',
      restored: 'ප්‍රතිසාධනය කළා',
      completed: 'ලබා ගත්තා',
      cancelled: 'ආයතනය අවලංගු කළා',
      expired: 'සිද්ධිය කල් ඉකුත් විය',
    },
    failures: {
      used: 'පිරිනැමීම තවදුරටත් වලංගු නොවීය. අලුත් එකක් ලබා ගැනීමට නැවත උත්සාහ කරන්න.',
      network: 'ආයතනයට ළඟා විය නොහැකි විය. නැවත උත්සාහ කරන්න.',
      lost: 'සම්බන්ධතාව බිඳී ගියා. නැවත උත්සාහ කරන්න.',
      failed: 'ආයතනය එය ප්‍රතික්ෂේප කළා. නැවත උත්සාහ කරන්න, නැතහොත් ඔවුන් අමතන්න.',
      unverified: 'එය ලැබුණු නමුත් සත්‍යාපනය කළ නොහැකි වූ නිසා සුරැකුවේ නැත.',
      'not-saved': 'එය මෙම දුරකථනයේ සුරැකිය නොහැකි විය.',
      unsupported: 'මෙම පසුම්බියට මෙම පිරිනැමීම භාවිත කළ නොහැක.',
      interrupted: 'අවසන් වීමට පෙර යෙදුම අගුළු වැටුණා. නැවත උත්සාහ කරන්න.',
    },
    oldKeyOffShort: 'ඔබේ පැරණි දුරකථනයේ යතුර {{when}} දින අක්‍රිය කළා.',
    unknownType: 'අක්තපත්‍රය',
    restore_one: 'අක්තපත්‍ර {{count}} ප්‍රතිසාධනය කරන්න',
    restore_other: 'අක්තපත්‍ර {{count}} ප්‍රතිසාධනය කරන්න',
    retry: 'නැවත උත්සාහ කරන්න',
    doneTitle: 'ප්‍රතිසාධනය කළා',
    restoredLine: '{{type}} ({{issuer}}) ප්‍රතිසාධනය කළා.',
    oldKeyOff: 'ඔබේ පැරණි දුරකථනයේ යතුර {{when}} දින අක්‍රිය කළා.',
    openCredential: 'අක්තපත්‍රය බලන්න',
    finish: 'අවසන් කරන්න',
    cancel: 'ප්‍රතිසාධන ඉල්ලීම අවලංගු කරන්න',
    cancelTitle: 'මෙම ප්‍රතිසාධන ඉල්ලීම අවලංගු කරනවාද?',
    cancelMessage:
      'කේතය වහාම ක්‍රියා කිරීම නවතී. දැනටමත් ප්‍රතිසාධනය කළ අක්තපත්‍ර මෙම පසුම්බියේ රැඳේ. ඔබට පසුව නව කේතයක් සෑදිය හැක.',
    cancelConfirm: 'ඉල්ලීම අවලංගු කරන්න',
    ended: {
      fulfilled: 'මෙම ප්‍රතිසාධන ඉල්ලීම අවසන්.',
      cancelled: 'මෙම ප්‍රතිසාධන ඉල්ලීම අවලංගු කළා. එහි කේතය තවදුරටත් ක්‍රියා නොකරයි.',
      expired: 'මෙම ප්‍රතිසාධන ඉල්ලීම කල් ඉකුත් වී ඇත. එහි කේතය තවදුරටත් ක්‍රියා නොකරයි.',
      open: 'මෙම ප්‍රතිසාධන ඉල්ලීම තවමත් විවෘතයි.',
    },
    startAgain: 'නව ප්‍රතිසාධන කේතයක් සාදන්න',
  },
  settings: {
    title: 'සැකසුම්',
    sections: {
      preferences: 'මනාපයන්',
      app: 'යෙදුම',
      developer: 'සංවර්ධක (සංවර්ධන අනුවාද සඳහා පමණි)',
    },
    language: 'භාෂාව',
    languageHint: 'මුළු යෙදුමේම භාෂාව වෙනස් කරයි.',
    languageSaved: 'භාෂාව වෙනස් කළා',
    languageNotSaved: 'භාෂාව වෙනස් කළා, නමුත් ඊළඟ වතාව සඳහා එය සුරැකිය නොහැකි විය.',
    appearance: 'පෙනුම',
    appearanceHint: 'මුළු යෙදුම සඳහාම ආලෝක හෝ අඳුරු වර්ණ.',
    appearanceSaved: 'පෙනුම වෙනස් කළා',
    appearanceNotSaved: 'පෙනුම වෙනස් කළා, නමුත් ඊළඟ වතාව සඳහා එය සුරැකිය නොහැකි විය.',
    security: 'ආරක්ෂාව',
    securityHint: 'පසුම්බි අගුල සහ ඇඟිලි සලකුණු හෝ මුහුණ මගින් අගුළු හැරීම',
    // needs native-speaker review (Decision 090)
    history: 'ඉතිහාසය',
    historyHint: 'එය තබා ගන්නා කාලය සහ එය මැකීම',
    // needs native-speaker review (Decision 091)
    recovery: 'නැති වූ දුරකථනයකින් අක්තපත්‍ර ප්‍රතිසාධනය කරන්න',
    recoveryHint: 'ඒවා නිකුත් කළ ආයතනවලින් නව පිටපත් ලබා ගන්න',
    about: 'යෙදුම ගැන',
    aboutHint: 'අනුවාදය සහ බලපත්‍ර',
    appVersion: 'යෙදුමේ අනුවාදය',
    diagnostics: 'පද්ධති පරීක්ෂා',
    diagnosticsHint: 'සංවර්ධක පරීක්ෂා (සංවර්ධන අනුවාද සඳහා පමණි)',
    uiKit: 'UI කට්ටලය',
    uiKitHint: 'සියලු සංරචක සහ තත්ත්වයන් (සංවර්ධන අනුවාද සඳහා පමණි)',
  },
  security: {
    title: 'ආරක්ෂාව',
    unlockSection: 'අගුළු හැරීම',
    testSection: 'පරීක්ෂාව',
    testHint: 'ඔබ UniVault අගුළු හරින ආකාරය උත්සාහ කරන්න. කිසිවක් වෙනස් නොවේ, බෙදා නොගැනේ.',
    testButton: 'අගුළු හැරීම පරීක්ෂා කරන්න',
    testReason: 'අගුළු හැරීම පරීක්ෂා කරන්න',
    testOkBiometric: '{{kind}} මඟින් අගුළු හරින ලදී.',
    testOkPin: 'ඔබේ PIN අංකයෙන් අගුළු හරින ලදී.',
    testFailed: {
      cancelled: 'අගුළු හැරුණේ නැත: ඔබ අවලංගු කළා.',
      'locked-out': 'අගුළු හැරුණේ නැත: වැරදි PIN අංක ඕනෑවට වඩා. රැඳී සිට නැවත උත්සාහ කරන්න.',
      'no-pin': 'අගුළු හැරුණේ නැත: PIN අංකයක් සකසා නැත.',
    },
    lockSection: 'අගුල',
    lockNow: 'දැන් අගුළු දමන්න',
    pinSection: 'PIN අංකය',
    changePin: 'PIN අංකය වෙනස් කරන්න',
    comingSoon: 'ඉක්මනින් පැමිණේ',
  },
  biometrics: {
    kind: {
      fingerprint: 'ඇඟිලි සලකුණ',
      face: 'මුහුණ හඳුනා ගැනීම',
      fingerprintOrFace: 'ඇඟිලි සලකුණ හෝ මුහුණ',
    },
    supported: 'මෙම දුරකථනය {{kind}} මඟින් අගුළු හැරීමට සහාය දක්වයි.',
    unavailable: {
      'no-hardware': 'මෙම දුරකථනයේ ඇඟිලි සලකුණු සහ මුහුණ මඟින් අගුළු හැරීම නොමැත.',
      'not-enrolled':
        'මෙම දුරකථනයේ ඇඟිලි සලකුණක් හෝ මුහුණක් සකසා නැත. මෙහි භාවිත කිරීමට දුරකථනයේ සැකසුම් තුළ එකක් එක් කරන්න.',
      'available-weak-only':
        'මෙම දුරකථනයේ {{kind}} මඟින් අගුළු හැරීම UniVault සඳහා ප්‍රමාණවත් තරම් ආරක්ෂිත නැත. ඔබේ PIN අංකය භාවිත කරන්න.',
      'unsupported-in-expo-go': '{{kind}} මඟින් අගුළු හැරීමට Expo Go නොව සම්පූර්ණ UniVault යෙදුම අවශ්‍යයි.',
    },
    sharedNotice: {
      fingerprint:
        'මෙම දුරකථනයේ ඇඟිලි සලකුණ සුරකින ලද ඕනෑම කෙනෙකුට UniVault අගුළු හැරිය හැක. මෙම දුරකථනයේ ඇති සියලු ඇඟිලි සලකුණු ඔබේ නම් පමණක් මෙය සක්‍රිය කරන්න.',
      face: 'මෙම දුරකථනයේ මුහුණ සුරකින ලද ඕනෑම කෙනෙකුට UniVault අගුළු හැරිය හැක. මෙම දුරකථනයේ සුරකින ලද සියලු මුහුණු ඔබේ නම් පමණක් මෙය සක්‍රිය කරන්න.',
      fingerprintOrFace:
        'මෙම දුරකථනයේ ඇඟිලි සලකුණ හෝ මුහුණ සුරකින ලද ඕනෑම කෙනෙකුට UniVault අගුළු හැරිය හැක. මෙම දුරකථනයේ ඇති සියලු ඇඟිලි සලකුණු සහ මුහුණු ඔබේ නම් පමණක් මෙය සක්‍රිය කරන්න.',
    },
    pinOnlyOption: 'ඔබට සැමවිටම PIN අංකය පමණක් භාවිත කළ හැක.',
    weakFace: {
      fingerprint:
        'මෙම දුරකථනයේ මුහුණ මඟින් අගුළු හැරීම කැමරාව භාවිත කරන අතර UniVault සඳහා ප්‍රමාණවත් තරම් ආරක්ෂිත නැත. ඔබට ඔබේ ඇඟිලි සලකුණ හෝ PIN අංකය භාවිත කළ හැක.',
      pin: 'මෙම දුරකථනයේ මුහුණ මඟින් අගුළු හැරීම කැමරාව භාවිත කරන අතර UniVault සඳහා ප්‍රමාණවත් තරම් ආරක්ෂිත නැත. ඔබට ඔබේ PIN අංකය භාවිත කළ හැක.',
    },
    switchLabel: '{{kind}} මඟින් අගුළු හරින්න',
    switchUnavailable: 'මෙම දුරකථනයේ නොමැත',
    enablePrompt: '{{kind}} මඟින් අගුළු හැරීම සක්‍රිය කරන්න',
    turnedOn: '{{kind}} මඟින් අගුළු හැරීම සක්‍රියයි',
    turnedOff: '{{kind}} මඟින් අගුළු හැරීම අක්‍රියයි',
    enableFailed: '{{kind}} මඟින් අගුළු හැරීම තවමත් අක්‍රියයි. නැවත උත්සාහ කරන්න.',
    disableReason: '{{kind}} මඟින් අගුළු හැරීම අක්‍රිය කරන්න',
  },
  setupBiometrics: {
    title: {
      fingerprint: 'අගුළු හැරීමට ඇඟිලි සලකුණ භාවිත කරන්නද?',
      face: 'අගුළු හැරීමට මුහුණ හඳුනා ගැනීම භාවිත කරන්නද?',
      fingerprintOrFace: 'අගුළු හැරීමට ඇඟිලි සලකුණ හෝ මුහුණ භාවිත කරන්නද?',
    },
    body: {
      fingerprint: 'ඔබේ ඇඟිලි සලකුණ මෙම දුරකථනයේම පවතී. UniVault එය කිසි විටෙක නොදකී.',
      face: 'ඔබේ මුහුණේ දත්ත මෙම දුරකථනයේම පවතී. UniVault ඒවා කිසි විටෙක නොදකී.',
      fingerprintOrFace: 'ඔබේ ඇඟිලි සලකුණ සහ මුහුණේ දත්ත මෙම දුරකථනයේම පවතී. UniVault ඒවා කිසි විටෙක නොදකී.',
    },
    pinStill: 'ඔබට සැමවිටම ඒ වෙනුවට ඔබේ PIN අංකය භාවිත කළ හැක.',
    turnOn: 'සක්‍රිය කරන්න',
    notNow: 'දැන් නොවේ',
    enabling: '{{kind}} මඟින් අගුළු හැරීම සක්‍රිය කරමින්…',
    success: {
      title: '{{kind}} මඟින් අගුළු හැරීම සක්‍රියයි',
      body: 'ඊළඟ වතාවේ ඔබේ {{kind}} මඟින් UniVault විවෘත කරන්න. ඔබට සැමවිටම ඒ වෙනුවට ඔබේ PIN අංකය භාවිත කළ හැක.',
      cta: 'ඉදිරියට',
    },
    failed: '{{kind}} මඟින් අගුළු හැරීම අක්‍රියයි. ඔබට පසුව සැකසුම් තුළ එය සක්‍රිය කළ හැක.',
  },
  lock: {
    title: 'UniVault අගුළු දමා ඇත',
    subtitle: 'ඉදිරියට යාමට අගුළු හරින්න',
    unlock: 'අගුළු හරින්න',
    usePin: 'PIN අංකය භාවිත කරන්න',
    reason: 'UniVault අගුළු හරින්න',
  },
  lockDelay: {
    title: 'යෙදුමෙන් ඉවත් වූ පසු අගුළු දමන්න',
    hint: 'ඔබ වෙනත් යෙදුමකට මාරු වූ විට හෝ තිරය නිවී ගිය විට UniVault කොතරම් ඉක්මනින් අගුළු වැටේද.',
    // needs native-speaker review
    reason: 'UniVault අගුළු වැටෙන වේලාව වෙනස් කරන්න',
    options: {
      immediately: 'වහාම',
      '30s': 'තත්පර 30',
      '1m': 'මිනිත්තු 1',
      '5m': 'මිනිත්තු 5',
    },
    saved: 'අගුළු සැකසුම වෙනස් කළා',
    notSaved: 'අගුළු සැකසුම වෙනස් කළා, නමුත් ඊළඟ වතාව සඳහා එය සුරැකිය නොහැකි විය.',
  },
  auth: {
    title: 'ඔබේ PIN අංකය ඇතුළත් කරන්න',
    wrong: 'එම PIN අංකය නිවැරදි නැත. නැවත උත්සාහ කරන්න.',
    attemptsLeft_one: 'කෙටි රැඳී සිටීමකට පෙර තවත් උත්සාහ {{count}} ක් ඉතිරියි.',
    attemptsLeft_other: 'කෙටි රැඳී සිටීමකට පෙර තවත් උත්සාහ {{count}} ක් ඉතිරියි.',
    correct: 'PIN අංකය නිවැරදියි',
    lockedSeconds_one: 'වැරදි උත්සාහ වැඩියි. තත්පර {{seconds}} කින් නැවත උත්සාහ කරන්න.',
    lockedSeconds_other: 'වැරදි උත්සාහ වැඩියි. තත්පර {{seconds}} කින් නැවත උත්සාහ කරන්න.',
    lockedMinutes_one: 'වැරදි උත්සාහ වැඩියි. මිනිත්තු {{minutes}} කින් නැවත උත්සාහ කරන්න.',
    lockedMinutes_other: 'වැරදි උත්සාහ වැඩියි. මිනිත්තු {{minutes}} කින් නැවත උත්සාහ කරන්න.',
    lockedHours_one: 'වැරදි උත්සාහ වැඩියි. පැය {{hours}} කින් නැවත උත්සාහ කරන්න.',
    lockedHours_other: 'වැරදි උත්සාහ වැඩියි. පැය {{hours}} කින් නැවත උත්සාහ කරන්න.',
    useBiometric: '{{kind}} භාවිත කරන්න',
    invalidated:
      'ඔබේ {{kind}} සැකසුම් වෙනස් විය. ඔබේ PIN අංකයෙන් අගුළු හරින්න, ඉන්පසු සැකසුම් තුළ {{kind}} මඟින් අගුළු හැරීම නැවත සක්‍රිය කරන්න.',
  },
  onboarding: {
    next: 'ඊළඟ',
    skip: 'මඟ හරින්න',
    skipHint: 'රහස්‍යතා තිරයට යයි',
    stepOf: 'පියවර {{total}} න් {{current}} වැන්න',
    language: {
      title: 'ඔබේ භාෂාව තෝරන්න',
      body: 'පසුව සැකසුම් තුළ එය වෙනස් කළ හැක.',
    },
    welcome: {
      title: 'UniVault වෙත සාදරයෙන් පිළිගනිමු',
      body: 'UniVault ඔබේ ඩිජිටල් අනන්‍යතාව ඔබේ දුරකථනයේ තබා ගනී.',
      body2: 'කුමක් බෙදා ගන්නේද, කා සමඟද යන්න ඔබ තීරණය කරයි.',
      restoring: 'දුරකථනයක් නැති වූ පසු ප්‍රතිසාධනය කරනවාද?', // needs native-speaker review (Decision 091)
    },
    // needs native-speaker review (Decision 091)
    recovery: {
      title: 'ඔබේ දුරකථනය නැති වුණාද?',
      firstTitle: 'පළමුව, මෙම පසුම්බිය සකසන්න',
      first:
        'සුපුරුදු පරිදි ඉදිරියට ගොස් මෙම දුරකථනය සඳහා නව PIN අංකයක් තෝරන්න. ඔබේ පැරණි PIN අංකය හෝ පැරණි දුරකථනය අවශ්‍ය නැත.',
      thenTitle: 'ඉන්පසු, ඔබේ අක්තපත්‍ර නැවත ඉල්ලන්න',
      then: 'එවිට UniVault ප්‍රතිසාධන කේතයක් පෙන්වයි. ඔබට අක්තපත්‍රයක් දුන් සෑම ආයතනයක්ම හමුවී හෝ සම්බන්ධ කරගෙන, කේතය පෙන්වා ඔබ කවුදැයි ඔප්පු කරන්න. ඔවුන් අනුමත කළ විට, ඔබේ අක්තපත්‍ර මෙම පසුම්බියට ලැබේ.',
      oldPhone: 'ආයතනයක් අනුමත කළ පසු ඔබේ පැරණි දුරකථනයට ඒවා තවදුරටත් භාවිත කළ නොහැක: එහි යතුරු අක්‍රිය කෙරේ.',
      continue: 'සැකසීම දිගටම කරන්න',
    },
    howItWorks: {
      title: 'එය ක්‍රියා කරන ආකාරය',
      lead: 'සරල පියවර තුනක්.',
      receiveTitle: 'ඔබට එය ලැබේ',
      receive: 'සේවා යෝජකයෙක් හෝ බැංකුවක් ඔබට අක්තපත්‍රයක් ලබා දෙයි.',
      keepTitle: 'ඔබ එය තබා ගනී',
      keep: 'එය ඔබේ දුරකථනයේ මෙම පසුම්බියේ පවතී.',
      showTitle: 'ඔබ එය පෙන්වයි',
      show: 'එය පරීක්ෂා කළ යුතු කෙනෙකුට පෙන්වන්න.',
      issuer: 'ආයතනය',
      holder: 'ඔබ',
      verifier: 'පරීක්ෂකයා',
    },
    selectiveDisclosure: {
      title: 'බෙදා ගන්නා දේ ඔබ තෝරයි',
      body: 'අවශ්‍ය දේ පමණක් බෙදා ගන්න. ඊට වඩා කිසිවක් නැත.',
      exampleTitle: 'උදාහරණයක් ලෙස',
      example: 'ඔබේ උපන් දිනය නොපෙන්වා ඔබ වයස 18ට වැඩි බව ඔප්පු කරන්න.',
    },
    security: {
      title: 'ඔබේ පසුම්බිය ආරක්ෂිතයි',
      lead: 'එය භාවිත කළ හැක්කේ ඔබට පමණි.',
      pin: 'සෑම බෙදා ගැනීමකටම පෙර ඔබ ඔබේ PIN අංකය හෝ ඇඟිලි සලකුණ භාවිත කරයි.',
      encrypted: 'ඔබේ අක්තපත්‍ර මෙම දුරකථනයේ සංකේතනය කර ඇත.',
      // needs native-speaker review
      offline: 'අන්තර්ජාලය නොමැතිව ඔබේ අක්තපත්‍ර විවෘත කළ හැක.',
    },
    privacy: {
      title: 'ඔබේ රහස්‍යතාව',
      lead: 'ඔබේ දත්ත ඔබේ පාලනයේ පවතී.',
      stays: 'ඔබේ අක්තපත්‍ර මෙම දුරකථනයේම පවතී.',
      shared: 'ඔබ අනුමත කළ විට පමණක් යමක් බෙදා ගැනේ. කුමක්දැයි ඔබ තෝරයි.',
      noUniVault: 'ඔබ බෙදා ගන්නා විට UniVault වෙත කිසිවක් යවනු නොලැබේ.',
      biometric: 'ඔබේ ඇඟිලි සලකුණු හෝ මුහුණේ දත්ත කිසි විටෙක ඔබේ දුරකථනයෙන් පිටතට නොයයි.',
      detailsLink: 'රහස්‍යතා විස්තර',
      understand: 'මට තේරුණා',
      cta: 'ආරක්ෂාව සකසන්න',
      ctaHint: 'පළමුව “මට තේරුණා” සලකුණු කරන්න',
      notSaved: 'මෙය සුරැකිය නොහැකි විය. ඊළඟ වතාවේ ඔබට මෙම තිර නැවත පෙනිය හැක.',
    },
    privacyDetails: {
      title: 'රහස්‍යතා විස්තර',
      onPhoneTitle: 'මෙම දුරකථනයේ පවතින දේ',
      // needs native-speaker review
      onPhone:
        'ඔබේ අක්තපත්‍ර සංකේතනය කර මෙම දුරකථනයේ තබා ඇත. කිසිදු සේවාදායකයක් ඒවායේ පිටපතක් තබා නොගනී. ඔබට අක්තපත්‍රයක් ලබා දුන් ආයතනය ඔබ පිළිබඳ එහිම වාර්තා තබා ගනී. ඔබේ දුරකථනයේ උපස්ථයක සංකේතනය කළ ගොනු තිබිය හැක, නමුත් වෙනත් දුරකථනයක ඒවා විවෘත කළ නොහැක.',
      sharingTitle: 'බෙදා ගන්නා දේ සහ එය සිදු වන විට',
      sharing:
        'යමෙකු අක්තපත්‍රයක් පරීක්ෂා කිරීමට ඉල්ලූ විට, ඉල්ලන්නේ කවුදැයි සහ ඉල්ලන්නේ කුමක්දැයි ඔබට පෙනේ. ඔබ අනුමත කරන දේ පමණක් ඔවුන් වෙත කෙලින්ම යවනු ලැබේ.',
      // needs native-speaker review
      checkingTitle: 'අක්තපත්‍ර වලංගුදැයි පරීක්ෂා කිරීම',
      // needs native-speaker review
      checking:
        'පසුම්බිය විවෘතව අන්තර්ජාලයට සම්බන්ධව ඇති විට, ඔබට ලබා දුන් අක්තපත්‍ර තවමත් වලංගුදැයි එය එක් එක් ආයතනයෙන් විමසයි; යම් අක්තපත්‍රයක් වෙනස් වූ විට එම ආයතනයට ඒ බව පසුම්බියට දැනුම් දිය හැක. එබැවින් ඔබේ පසුම්බිය විවෘත වන විට, එහි අන්තර්ජාල ලිපිනය සහ එම ආයතනයේ කුමන අක්තපත්‍ර ඔබ සතුදැයි එම ආයතනයට පෙනේ. ඔබේ අනෙක් අක්තපත්‍ර ගැන එයට කිසිවක් නොපෙනෙන අතර, වෙන කිසිවෙකුගෙන් විමසන්නේ නැත.',
      // needs native-speaker review
      loggingTitle: 'ඔබ බෙදා ගන්නා විට වාර්තා වන දේ',
      // needs native-speaker review
      logging:
        'ඔබ බෙදා ගන්නා දේ සත්‍යාපකයෙකු පරීක්ෂා කරන විට, සත්‍යාපන සේවාව එම පරීක්ෂාව පිළිබඳ කෙටි වාර්තාවක් තබා ගනී: එය සිදු වූ වේලාව, එහි ප්‍රතිඵලය කේතයක් ලෙස (උදාහරණයක් ලෙස “accepted” හෝ “expired”), දුරකථන වේදිකාව සහ යෙදුමේ අනුවාදය (උදාහරණයක් ලෙස “android/1.0.0”) සහ සෑම දිනකම වෙනස් වන, ඔබේ අන්තර්ජාල ලිපිනය බවට නැවත හැරවිය නොහැකි ජාල කේතයක්. එය කිසි විටෙකත් ඔබේ විස්තර, ඔබ බෙදා ගත් දේ හෝ ඔබ කවුදැයි වාර්තා නොකරයි. මෙම වාර්තා දින 180 කට පසු මකා දමනු ලැබේ.',
      univaultTitle: 'UniVault වෙත ලැබෙන දේ',
      univault: 'කිසිවක් නැත. ඔබ බෙදා ගන්නා විට පසුම්බිය UniVault වෙත කිසිවක් නොයවයි.',
      removingTitle: 'ඔබ යෙදුම ඉවත් කළහොත්',
      removing: 'ඔබේ අක්තපත්‍රද ඒ සමඟ ඉවත් වේ. අක්තපත්‍රය ලබා දුන් ආයතනයෙන් එය නැවත නිකුත් කරන ලෙස ඉල්ලන්න.',
      version: 'රහස්‍යතා පාඨයේ අනුවාදය: {{version}}',
    },
  },
  setup: {
    title: 'ආරක්ෂාව සකසන්න',
    intro: {
      title: 'ඔබේ PIN අංකය සකසන්න',
      body: 'ඉලක්කම් 6 ක PIN අංකයක් සාදන්න. UniVault විවෘත කිරීමට සහ සෑම බෙදා ගැනීමක්ම අනුමත කිරීමට ඔබ එය භාවිත කරයි.',
      cta: 'PIN අංකය සාදන්න',
    },
    create: {
      title: 'ඔබේ PIN අංකය සාදන්න',
      body: 'ඉලක්කම් 6 ක් ඇතුළත් කරන්න. අනුමාන කිරීමට අපහසු අංක තෝරන්න.',
    },
    confirm: {
      title: 'ඔබේ PIN අංකය තහවුරු කරන්න',
      body: 'එම ඉලක්කම් 6 නැවත ඇතුළත් කරන්න.',
    },
    success: {
      title: 'PIN අංකය සකසා ඇත',
      body: 'UniVault විවෘත කිරීමට සහ සෑම බෙදා ගැනීමක්ම අනුමත කිරීමට ඔබ මෙම PIN අංකය භාවිත කරයි.',
      cta: 'ඉදිරියට',
    },
    finish: {
      title: 'සැකසීම අවසන් කරන්න',
      body: 'ඔබේ PIN අංකය සකසා ඇත. තව එක් පියවරකින් UniVault සූදානම්.',
      cta: 'ඉදිරියට',
      reason: 'සැකසීම අවසන් කිරීමට ඔබේ PIN අංකය ඇතුළත් කරන්න',
    },
    weak: 'මෙම PIN අංකය අනුමාන කිරීමට පහසුය. පුනරාවර්තන හෝ අනුක්‍රමික අංක භාවිත නොකරන්න.',
    mismatch: 'PIN අංක නොගැළපේ. ඔබේ නව PIN අංකය නැවත ඇතුළත් කරන්න.',
    restart: 'අපි නැවත ආරම්භ කරමු',
    saveFailed: 'යමක් වැරදී ඇත. කරුණාකර ඔබේ PIN අංකය නැවත සාදන්න.',
    saving: 'ඔබේ PIN අංකය ආරක්ෂා කරමින්…',
    startAgain: 'නැවත ආරම්භ කරන්න',
    notCompleted: 'යමක් වැරදී ඇත. කරුණාකර නැවත උත්සාහ කරන්න.',
  },
  // needs native-speaker review (startup, setup.finish, diagnostics.keys*)
  startup: {
    damaged: {
      title: 'ඔබේ පසුම්බිය යළි සැකසිය යුතුය',
      body: 'UniVault හි ආරක්ෂක දත්ත හානි වී ඇත. ඔබේ අක්තපත්‍ර ආරක්ෂා කිරීමට පසුම්බිය යළි සැකසිය යුතුය. ඔබ නව PIN අංකයක් සකසා, ඔබේ අක්තපත්‍ර නැවත නිකුත් කරන ලෙස ආයතනවලින් ඉල්ලනු ඇත.',
      reset: 'පසුම්බිය යළි සකසන්න',
      confirmTitle: 'පසුම්බිය යළි සකසන්නද?',
      confirmMessage: 'මෙම දුරකථනයේ ඇති ඔබේ PIN අංකය, යතුරු සහ අක්තපත්‍ර මකා දැමේ. මෙය ආපසු හැරවිය නොහැක.',
      failed: 'පසුම්බිය යළි සැකසිය නොහැකි විය. ඔබේ දුරකථනය අගුළු හැර නැවත උත්සාහ කරන්න.',
    },
    unavailable: {
      title: 'ඔබේ පසුම්බිය දැන් විවෘත කළ නොහැක',
      body: 'ඔබේ දුරකථනය අගුළු හැර නැවත උත්සාහ කරන්න.',
    },
  },
  pin: {
    dots: 'ඉලක්කම් {{total}} න් {{count}} ක් ඇතුළත් කර ඇත',
    keypad: 'අංක පුවරුව',
    checking: 'ඔබේ PIN අංකය පරීක්ෂා කරමින්…',
    delete: 'මකන්න',
  },
  about: {
    title: 'යෙදුම ගැන',
    description:
      'UniVault යනු පෞද්ගලිකත්වය රකින අනන්‍යතා පසුම්බියකි: ඔබගේ අක්තපත්‍ර මෙම දුරකථනයේ තබාගෙන බෙදා ගන්නා දේ ඔබම තෝරයි.',
    appVersion: 'යෙදුමේ අනුවාදය',
    sdkVersion: 'Expo SDK',
    // 1 Dec 2026: needs native-speaker review (until copyFailed)
    buildInfo: 'මෙම යෙදුම් අනුවාදය',
    commit: 'මූලාශ්‍ර අනුවාදය (commit)',
    commitDate: 'මූලාශ්‍ර අනුවාදයේ දිනය',
    reactNative: 'React Native අනුවාදය',
    system: 'දුරකථනයේ පද්ධතිය',
    runsIn: 'ක්‍රියාත්මක වන්නේ',
    environment: { expoGo: 'Expo Go', standalone: 'ස්වාධීන යෙදුම' },
    mode: 'ප්‍රකාරය',
    modes: { development: 'සංවර්ධන', production: 'නිෂ්පාදන' },
    copy: 'අනුවාදයේ තොරතුරු පිටපත් කරන්න',
    copied: 'අනුවාදයේ තොරතුරු පිටපත් කළා',
    copyFailed: 'අනුවාදයේ තොරතුරු පිටපත් කිරීමට නොහැකි විය',
    licences: 'බලපත්‍ර',
    fontLicence:
      'සිංහල අකුරු සඳහා Noto Sans Sinhala අකුරු මුහුණත භාවිත කරයි, © 2022 The Noto Project Authors, SIL Open Font License, Version 1.1 යටතේ.',
  },
  uiKit: {
    title: 'UI කට්ටලය',
    unavailable: 'UI කට්ටලය ලබා ගත හැක්කේ සංවර්ධන අනුවාදවල පමණි.',
    intro: 'වත්මන් භාෂාවෙන් සහ තේමාවෙන් ({{scheme}} ප්‍රකාරය) සියලු පොදු සංරචක. සංවර්ධන අනුවාද සඳහා පමණි.',
    schemeLight: 'ආලෝකමත්',
    schemeDark: 'අඳුරු',
    sections: {
      buttons: 'බොත්තම්',
      statuses: 'අක්තපත්‍ර තත්ත්වයන්',
      cards: 'අක්තපත්‍ර කාඩ්පත්',
      badges: 'ලාංඡන',
      list: 'ලැයිස්තු අයිතම',
      header: 'ශීර්ෂය',
      states: 'පූරණය, හිස් සහ දෝෂ තත්ත්වයන්',
      feedback: 'දැනුම්දීම සහ තහවුරු කිරීම',
      offline: 'නොබැඳි දැනුම්දීම',
      disclosure: 'සත්‍යාපක අනන්‍යතාව',
    },
    variants: {
      primary: 'ප්‍රධාන',
      secondary: 'ද්විතීයික',
      destructive: 'විනාශකාරී',
      text: 'පෙළ බොත්තම',
      onBrand: 'නාවික පසුබිම මත',
      inverse: 'ප්‍රතිලෝම',
      textOnBrand: 'නාවික මත පෙළ බොත්තම',
    },
    disabled: '{{variant}} (අක්‍රිය)',
    loading: '{{variant}} (පූරණය වෙමින්)',
    tones: {
      valid: 'වලංගු වර්ණ',
      expired: 'කල් ඉකුත් වර්ණ',
      revoked: 'අවලංගු කළ වර්ණ',
      pending: 'රැඳී ඇති වර්ණ',
      neutral: 'මධ්‍යස්ථ (තත්ත්වයක් නොවේ)',
    },
    onBrandSample: 'නාවික කාඩ්පතක් මත බොත්තම්',
    inverseSample: 'නාවික මත ප්‍රධාන බොත්තම – අගුළු තිරය වැනි සම්පූර්ණ නාවික තිර මත පමණි',
    swipeHint: 'දැනුම්දීමක් ඉවත් කිරීමට එය වමට හෝ දකුණට ස්වයිප් කරන්න.',
    offlineSample: 'පැය 2 කට පෙර',
    listTitle: 'ලැයිස්තු අයිතමයේ මාතෘකාව',
    listSubtitle: 'විශාල අකුරු ප්‍රමාණවලදී දෙවන පේළියකට යා හැකි උප මාතෘකාවක්',
    listValue: 'අගය',
    headerTitle: 'තිරයේ මාතෘකාව',
    headerAction: 'උදාහරණ ක්‍රියාව',
    headerAction2: 'දෙවන උදාහරණ ක්‍රියාව',
    headerInTabs: 'සෑම ටැබ් තිරයකම සහ ටැබයක් තුළ ඇති සෑම තිරයකම: නාවික ශීර්ෂය',
    headerOutside: 'ටැබ්වලින් පිටත පමණි: පෘෂ්ඨ ශීර්ෂය',
    loadingMessage: 'උදාහරණය පූරණය වෙමින්…',
    emptyTitle: 'මෙහි කිසිවක් නැත',
    emptyMessage: 'හිස් තත්ත්වයක් මෙහි දිස්වන දේ සහ එය එක් කරන ආකාරය පැහැදිලි කරයි.',
    errorMessage: 'දෝෂ තත්ත්වයක් වැරදුණු දේ පවසා නැවත උත්සාහ කිරීමට ඉඩ දෙයි.',
    showToast: 'දැනුම්දීමක් පෙන්වන්න',
    showThreeToasts: 'දැනුම්දීම් තුනක් පෙළගස්වන්න',
    toastMessage: 'උදාහරණ දැනුම්දීම {{n}}',
    confirm: 'තහවුරු කිරීමක් විවෘත කරන්න',
    confirmDestructive: 'විනාශකාරී තහවුරු කිරීමක් විවෘත කරන්න',
    confirmTitle: 'ඉදිරියට යනවාද?',
    confirmMessage: 'වැදගත් ක්‍රියාවකට පෙර තහවුරු කිරීමක් විමසයි.',
    confirmAction: 'ඉදිරියට යන්න',
    destructiveTitle: 'මෙම අක්තපත්‍රය ඉවත් කරනවාද?',
    destructiveMessage: 'මෙය අහෝසි කළ නොහැක. (උදාහරණයක් පමණි: කිසිවක් ඉවත් නොකෙරේ.)',
    destructiveAction: 'ඉවත් කරන්න',
    confirmed: 'තහවුරු කළා (උදාහරණය)',
    cancelled: 'අවලංගු කළා (උදාහරණය)',
    pressed: 'එබුවා (උදාහරණය)',
  },
  // 1 Dec 2026: needs native-speaker review
  verifier: {
    verified: 'UniVault විසින් සත්‍යාපිතයි',
    unverified: 'මෙම ආයතනය UniVault විසින් සත්‍යාපනය කර නැත',
    // needs native-speaker review (3 Dec 2026)
    verifiedLabel: 'UniVault විසින් සත්‍යාපිතයි: මෙම ආයතනය කවුදැයි UniVault පරීක්ෂා කළේය',
    // needs native-speaker review (3 Dec 2026)
    legalName: 'නීතිමය නම: {{name}}',
    // needs native-speaker review (3 Dec 2026)
    mixedScripts:
      'මෙම නම හොඳින් පරීක්ෂා කරන්න: එහි විවිධ අක්ෂර මාලා මිශ්‍ර වී ඇති බැවින්, එය වෙනත් ආයතනයක නමක් අනුකරණය කළ හැක.',
    privacy: 'රහස්‍යතා ප්‍රතිපත්තිය',
    open: {
      title: 'රහස්‍යතා ප්‍රතිපත්තිය විවෘත කරන්නද?',
      message: 'මෙය පසුම්බියෙන් පිටත, ඔබගේ බ්‍රවුසරයේ {{host}} විවෘත කරයි.',
      confirm: 'විවෘත කරන්න',
    },
    error: {
      title: 'ඉල්ලන්නේ කවුරුන්දැයි තහවුරු කළ නොහැක',
      invalid: 'මෙම ආයතනයේ අනන්‍යතාව තහවුරු කළ නොහැකි විය. එය සමඟ කිසිවක් බෙදා නොගන්න.',
      network: 'ආයතනයේ අනන්‍යතාව පරීක්ෂා කළ නොහැකි විය. ඔබගේ සම්බන්ධතාව පරීක්ෂා කර නැවත උත්සාහ කරන්න.',
    },
  },
  toast: {
    dismiss: 'පණිවිඩය ඉවත් කරන්න',
  },
  ago: {
    // needs native-speaker review
    justNow: 'මේ දැන්',
    // needs native-speaker review
    minutes_one: 'මිනිත්තු {{count}} කට පෙර',
    // needs native-speaker review
    minutes_other: 'මිනිත්තු {{count}} කට පෙර',
    // needs native-speaker review
    hours_one: 'පැය {{count}} කට පෙර',
    // needs native-speaker review
    hours_other: 'පැය {{count}} කට පෙර',
    // needs native-speaker review
    days_one: 'දින {{count}} කට පෙර',
    // needs native-speaker review
    days_other: 'දින {{count}} කට පෙර',
    // needs native-speaker review
    onDate: '{{date}} දින',
  },
  stale: {
    // needs native-speaker review
    marker: 'යල් පැන ගොස් තිබිය හැක',
  },
  offline: {
    // needs native-speaker review
    you: 'අන්තර්ජාල සම්බන්ධතාවයක් නැත',
    // needs native-speaker review
    available: 'අන්තර්ජාල සම්බන්ධතාවයක් නැත. ඔබේ අක්තපත්‍ර තවමත් භාවිත කළ හැක.',
    // needs native-speaker review
    needed: 'අක්තපත්‍රයක් එක් කිරීමට අන්තර්ජාල සම්බන්ධතාවක් අවශ්‍යයි.',
    lastChecked: 'තත්ත්වය අවසන් වරට පරීක්ෂා කළේ {{time}}',
  },
  diagnostics: {
    title: 'පද්ධති පරීක්ෂා',
    benchmarkTitle: 'ගුප්තකේතන මිනුම',
    benchmarkHint: 'මෙම දුරකථනයේ ගුප්තකේතන වේගය මනියි',
    intro:
      'සංවර්ධකයින් සඳහා පරීක්ෂා. මේවා කෘත්‍රිම පරීක්ෂණ දත්ත පමණක් භාවිත කරන අතර අක්තපත්‍රවල අන්තර්ගතය කිසිවිට නොපෙන්වයි.',
    unavailable: 'පද්ධති පරීක්ෂා ලබා ගත හැක්කේ සංවර්ධන අනුවාදවල පමණි.',
    environment: 'යෙදුම සහ උපාංගය',
    appVersion: 'යෙදුමේ අනුවාදය',
    sdkVersion: 'Expo SDK',
    platform: 'වේදිකාව',
    hermes: 'Hermes එන්ජිම',
    on: 'සක්‍රියයි',
    off: 'අක්‍රියයි',
    apiBaseUrl: 'API මූලික ලිපිනය',
    apiProblem: {
      missing: 'සකසා නැත. wallet/.env වෙත EXPO_PUBLIC_API_BASE_URL එක් කර Expo නැවත ආරම්භ කරන්න.',
      placeholder:
        'තවමත් උදාහරණ අගයයි. ඔබගේ පරිගණකයේ LAN IP ලිපිනය wallet/.env හි දමා Expo නැවත ආරම්භ කරන්න.',
      invalid: 'වලංගු http(s) ලිපිනයක් නොවේ. wallet/.env හි EXPO_PUBLIC_API_BASE_URL පරීක්ෂා කරන්න.',
    },
    loopbackWarning:
      'මෙය දුරකථනයටම (localhost) යොමු වේ. සැබෑ දුරකථනයකට ඔබගේ පරිගණකයේ LAN IP ලිපිනය හෝ tunnel එකක් අවශ්‍යයි.',
    cryptoTitle: 'crypto-core පරීක්ෂාව',
    cryptoDescription:
      'යෙදුම සමඟ ඇති කෘත්‍රිම SD-JWT එකක් පොදු ගුප්ත කේතන පුස්තකාලයෙන් විකේතනය කර සෑම හෙළිදරව් කිරීමක digest එකක්ම පරීක්ෂා කරයි.',
    apiTitle: 'API වෙත ළඟා වීම',
    apiDescription: 'UniVault සේවාදායකයේ GET /health අමතයි.',
    run: 'පරීක්ෂාව ධාවනය කරන්න',
    runLabel: '{{name}} ධාවනය කරන්න',
    pass: 'සාර්ථකයි',
    fail: 'අසාර්ථකයි',
    notRun: 'තවම ධාවනය කර නැත',
    disclosures: 'හෙළිදරව් කිරීම් {{expected}} න් {{count}} ක් විකේතනය විය',
    duration: 'මිලි තත්පර {{ms}} ක් ගත විය',
    reason: 'හේතුව: {{reason}}',
    reachable: 'ළඟා විය හැක: සේවාදායක තත්ත්වය “{{status}}” (HTTP {{http}})',
    unreachable: 'ළඟා විය නොහැක ({{code}})',
    notConfigured: 'පළමුව API මූලික ලිපිනය සකසන්න.',
    lastLock: 'අවසන් අගුළු දැමීමේ හේතුව',
    perfTitle: 'කාර්ය සාධන සටහන (NFR-07)',
    perfDescription:
      'සංවර්ධන අනුවාද සඳහා පමණි, පෙරනිමියෙන් අක්‍රියයි. සක්‍රිය විට, සෑම බෙදාගැනීමකම එක් එක් පියවරට ගත වූ කාලය සටහන් වේ: ස්කෑන් කිරීමේ සිට සමාලෝචනය දක්වා, අවසරය, ඉදිරිපත් කිරීම සැකසීම සහ පිළිතුර. කාල පරාස, ආකෘතිය, අක්තපත්‍ර වර්ගය සහ ප්‍රතිඵලය පමණි; කිසිදා විස්තර, සත්‍යාපකයාගේ ලිපින හෝ ඉල්ලීමේ දත්ත නොවේ.',
    perfSwitch: 'බෙදාගැනීමේ කාල සටහන් කරන්න',
    perfCount_one: 'වාර {{count}} ක් සටහන් කළා (ශීත {{cold}})',
    perfCount_other: 'වාර {{count}} ක් සටහන් කළා (ශීත {{cold}})',
    perfLatest: 'නවතම (ms): P1 {{p1}} · P2 {{p2}} · P3 {{p3}} · P4 {{p4}}',
    perfExport: 'කාල අපනයනය කරන්න',
    perfExportTitle: 'UniVault කාර්ය සාධන සටහන',
    perfExportFailed: 'කාල අපනයනය කළ නොහැකි විය.',
    perfClear: 'කාල මකන්න',
    perfClearTitle: 'කාර්ය සාධන සටහන මකන්නද?',
    perfClearMessage_one: 'සටහන් කළ වාර {{count}} ක් මැකෙනු ඇත.',
    perfClearMessage_other: 'සටහන් කළ වාර {{count}} ක් මැකෙනු ඇත.',
    perfCleared: 'කාර්ය සාධන සටහන මැකුවා',
    perfNotSaved: 'කාර්ය සාධන සටහන වෙනස් කළ නොහැකි විය.',
    captureTitle: 'තිර ග්‍රහණය',
    captureSwitch: 'තිර රූ සහ මෑත යෙදුම් පෙරදසුන අවහිර කරන්න',
    captureHint:
      'සංවර්ධන අනුවාද සඳහා පමණි, පෙරනිමියෙන් අක්‍රියයි. නිකුතු අනුවාද සැමවිටම මුළු පසුම්බියේම තිර රූ සහ මෑත යෙදුම් පෙරදසුන අවහිර කරයි.',
    lockReason: {
      'app-start': 'යෙදුම ආරම්භය',
      background: 'යෙදුමෙන් ඉවත් විය',
      manual: 'දැන් අගුළු දමන්න',
      none: 'තවම අගුළු දමා නැත',
    },
    resetTitle: 'පළමු ආරම්භය',
    resetDescription:
      'පළමු ආරම්භක තිර නැවත පෙන්වයි. පළමු ආරම්භය සහ රහස්‍යතා සලකුණු ඉවත් කර PIN අංකය (සත්‍යාපකය සහ උත්සාහ වාර්තාව) සහ සියලු හිමිකරු යතුරු මකයි; භාෂාව සහ පෙනුම තබා ගනී.',
    resetButton: 'පළමු ආරම්භය යළි සකසන්න',
    resetConfirmTitle: 'පළමු ආරම්භය යළි සකසන්නද?',
    resetConfirmMessage: 'යෙදුම පළමු ආරම්භක තිර විවෘත කරයි. ඔබේ භාෂාව සහ පෙනුම එලෙසම පවතී.',
    resetConfirm: 'යළි සකසන්න',
    resetDone: 'පළමු ආරම්භය යළි සකසන ලදී',
    resetFailed: 'පළමු ආරම්භය යළි සැකසිය නොහැකි විය.',
    // needs native-speaker review
    rs256Title: 'අත්සන් පරීක්ෂාව (RS256)',
    // needs native-speaker review
    rs256Description:
      'ලැබෙන අක්තපත්‍ර පරීක්ෂා කරන කේතයෙන්ම ප්‍රකාශිත පරීක්ෂණ අත්සන් (නිවැරදි සහ වැරදි) සත්‍යාපනය කරයි.',
    // needs native-speaker review
    rs256Result: 'පරීක්ෂණ අත්සන් {{total}}න් {{passed}}ක් බලාපොරොත්තු වූ පරිදිය',
    // needs native-speaker review
    rs256Average: 'එක් සත්‍යාපනයකට සාමාන්‍ය කාලය: {{ms}} ms',
    pinTitle: 'PIN හැෂ් කිරීමේ කාලය',
    pinDescription:
      'පෙරනිමි PIN පරාමිතීන් සමඟ අහඹු දත්ත මත (කිසි විටෙක PIN අංකයක් නොවේ) එක් scrypt ව්‍යුත්පන්නයක කාලය මනියි. ඉලක්කය: මධ්‍යම පෙළේ Android දුරකථනයක මිලිතත්පර 250–500.',
    pinParams: 'scrypt N = {{N}}, r = {{r}}, p = {{p}} ({{mib}} MiB)',
    pinResult: 'මිලිතත්පර {{ms}}',
    keysTitle: 'හිමිකරු යතුරු',
    keysDescription:
      'පසුම්බියේ යතුරු යුගල: පොදු තොරතුරු පමණි. ස්වයං පරීක්ෂාව තාවකාලික යතුරක් සාදා, අත්සන් කර, සත්‍යාපනය කර, මකා දමයි.',
    keysCount: 'යතුරු ගණන',
    keysInstallation: 'ස්ථාපන යතුර',
    keysNone: 'නැත',
    keysAlgorithm: 'ඇල්ගොරිතමය',
    keysCreated: 'සෑදූ දිනය',
    keysRun: 'යතුරු ස්වයං පරීක්ෂාව ධාවනය කරන්න',
    keysUnreadable: 'යතුරු කියවිය නොහැකි විය.',
    // needs native-speaker review
    vaultTitle: 'ආරක්ෂිත ගබඩාව',
    // needs native-speaker review
    vaultDescription:
      'සංකේතනය කළ අක්තපත්‍ර ගොනු. අමු ගොනුව සංකේතනය කළ දත්ත වේ: අක්තපත්‍රවල අන්තර්ගතය මෙහි කිසිවිට නොපෙන්වයි.',
    // needs native-speaker review
    vaultCount: 'අක්තපත්‍ර ගණන',
    // needs native-speaker review
    vaultUnreadable: 'ඉන් කියවිය නොහැකි ගණන',
    // needs native-speaker review
    vaultAdd: 'නියැදි අක්තපත්‍රයක් එක් කරන්න',
    // needs native-speaker review
    vaultAdded: 'නියැදි අක්තපත්‍රය එක් කළා',
    // needs native-speaker review
    vaultMixed: 'මිශ්‍ර නියැදි එක් කරන්න',
    // needs native-speaker review
    vaultMixedAdded: 'මිශ්‍ර නියැදි එක් කළා',
    // needs native-speaker review
    vaultSelfTest: 'ගබඩා ස්වයං පරීක්ෂාව ධාවනය කරන්න',
    // needs native-speaker review
    vaultRaw: 'අමු ගොනුව පෙන්වන්න',
    // needs native-speaker review
    vaultCorrupt: 'එක් වාර්තාවක් හානි කරන්න',
    // needs native-speaker review
    vaultCorrupted: 'එක් වාර්තාවක් හානි කළා',
    // needs native-speaker review
    vaultEmpty: 'ගබඩාව හිස්ය.',
    // needs native-speaker review
    vaultFailed: 'එය සාර්ථක නොවීය.',
  },
  errors: {
    title: 'යම් දෝෂයක් සිදු විය',
    boundaryTitle: 'යම් දෝෂයක් සිදු විය',
    boundaryMessage: 'මෙම තිරයේ අනපේක්ෂිත ගැටලුවක් ඇති විය. ඔබගේ අක්තපත්‍රවලට කිසිදු බලපෑමක් නැත.',
  },
  notFound: {
    title: 'පිටුව හමු නොවීය',
    message: 'මෙම තිරය නොපවතී.',
    goHome: 'මගේ අක්තපත්‍ර වෙත යන්න',
  },
};
