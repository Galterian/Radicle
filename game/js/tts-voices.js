// Voices for the text to speech (user 2026-12-07: "use the text to speech <language>", "based on the NPC personality",
// "the NPC personality also includes the race and the unit type"). Pure, no imports: the browser (start-screen language
// list), the desktop peer and the phone's nodejs-mobile (no Intl, no Unicode property escapes) load the same file.
//   LOCALES          — every Edge neural voice by locale (generated 2026-12-07 from the live voices/list: 142 locales,
//                      315 voices; tools/out/_tts_voices_gen.mjs). 'Name:G' = <locale>-<Name>Neural, G = M | F.
//   ttsLanguages()   — [{code, name, voices}] for the language select, English (United States) first
//   voicesFor(lang)  — [{name, gender, multilingual?}] — the language's own voices (the exact locale first, then the
//                      other locales of the language), then the 8 Multilingual voices, which read any language's text
//   voiceFor(who)    — {voice, rate, pitch, volume, gender}: one unit's voice, the same on every device (seeded by `key`)
// bg / ja / … have 2 voices each: there the personality is heard in rate (%) and pitch (Hz), which tts.mjs ssml() takes.
export const DEFAULT_LANG = 'en-US';
export const LOCALES = {
  'af-ZA': ['Afrikaans (South Africa)', 'Adri:F Willem:M'],
  'am-ET': ['Amharic (Ethiopia)', 'Ameha:M Mekdes:F'],
  'ar-AE': ['Arabic (United Arab Emirates)', 'Fatima:F Hamdan:M'],
  'ar-BH': ['Arabic (Bahrain)', 'Ali:M Laila:F'],
  'ar-DZ': ['Arabic (Algeria)', 'Amina:F Ismael:M'],
  'ar-EG': ['Arabic (Egypt)', 'Salma:F Shakir:M'],
  'ar-IQ': ['Arabic (Iraq)', 'Bassel:M Rana:F'],
  'ar-JO': ['Arabic (Jordan)', 'Sana:F Taim:M'],
  'ar-KW': ['Arabic (Kuwait)', 'Fahed:M Noura:F'],
  'ar-LB': ['Arabic (Lebanon)', 'Layla:F Rami:M'],
  'ar-LY': ['Arabic (Libya)', 'Iman:F Omar:M'],
  'ar-MA': ['Arabic (Morocco)', 'Jamal:M Mouna:F'],
  'ar-OM': ['Arabic (Oman)', 'Abdullah:M Aysha:F'],
  'ar-QA': ['Arabic (Qatar)', 'Amal:F Moaz:M'],
  'ar-SA': ['Arabic (Saudi Arabia)', 'Hamed:M Zariyah:F'],
  'ar-SY': ['Arabic (Syria)', 'Amany:F Laith:M'],
  'ar-TN': ['Arabic (Tunisia)', 'Hedi:M Reem:F'],
  'ar-YE': ['Arabic (Yemen)', 'Maryam:F Saleh:M'],
  'az-AZ': ['Azerbaijani (Azerbaijan)', 'Babek:M Banu:F'],
  'bg-BG': ['Bulgarian (Bulgaria)', 'Borislav:M Kalina:F'],
  'bn-BD': ['Bangla (Bangladesh)', 'Nabanita:F Pradeep:M'],
  'bn-IN': ['Bangla (India)', 'Bashkar:M Tanishaa:F'],
  'bs-BA': ['Bosnian (Bosnia and Herzegovina)', 'Vesna:F Goran:M'],
  'ca-ES': ['Catalan', 'Enric:M Joana:F'],
  'cs-CZ': ['Czech (Czech)', 'Antonin:M Vlasta:F'],
  'cy-GB': ['Welsh (United Kingdom)', 'Aled:M Nia:F'],
  'da-DK': ['Danish (Denmark)', 'Christel:F Jeppe:M'],
  'de-AT': ['German (Austria)', 'Ingrid:F Jonas:M'],
  'de-CH': ['German (Switzerland)', 'Jan:M Leni:F'],
  'de-DE': ['German (Germany)', 'Tanja:F Christoph:M'],
  'el-GR': ['Greek (Greece)', 'Athina:F Nestoras:M'],
  'en-AU': ['English (Australia)', 'WilliamMultilingual:M Natasha:F'],
  'en-CA': ['English (Canada)', 'Clara:F Liam:M'],
  'en-GB': ['English (United Kingdom)', 'Libby:F Maisie:F Ryan:M Sonia:F Thomas:M'],
  'en-HK': ['English (Hong Kong SAR)', 'Yan:F Sam:M'],
  'en-IE': ['English (Ireland)', 'Connor:M Emily:F'],
  'en-IN': ['English (India)', 'NeerjaExpressive:F Neerja:F Prabhat:M'],
  'en-KE': ['English (Kenya)', 'Asilia:F Chilemba:M'],
  'en-NG': ['English (Nigeria)', 'Abeo:M Ezinne:F'],
  'en-NZ': ['English (New Zealand)', 'Mitchell:M Molly:F'],
  'en-PH': ['English (Philippines)', 'James:M Rosa:F'],
  'en-SG': ['English (Singapore)', 'Luna:F Wayne:M'],
  'en-TZ': ['English (Tanzania)', 'Elimu:M Imani:F'],
  'en-US': ['English (United States)', 'Ava:F Andrew:M Emma:F Brian:M Ana:F AndrewMultilingual:M Aria:F AvaMultilingual:F BrianMultilingual:M Christopher:M EmmaMultilingual:F Eric:M Guy:M Jenny:F Michelle:F Roger:M Steffan:M'],
  'en-ZA': ['English (South Africa)', 'Leah:F Luke:M'],
  'es-AR': ['Spanish (Argentina)', 'Elena:F Tomas:M'],
  'es-BO': ['Spanish (Bolivia)', 'Marcelo:M Sofia:F'],
  'es-CL': ['Spanish (Chile)', 'Catalina:F Lorenzo:M'],
  'es-CO': ['Spanish (Colombia)', 'Gonzalo:M Salome:F'],
  'es-CR': ['Spanish (Costa Rica)', 'Juan:M Maria:F'],
  'es-CU': ['Spanish (Cuba)', 'Belkys:F Manuel:M'],
  'es-DO': ['Spanish (Dominican Republic)', 'Emilio:M Ramona:F'],
  'es-EC': ['Spanish (Ecuador)', 'Andrea:F Luis:M'],
  'es-ES': ['Spanish (Spain)', 'Ximena:F Alvaro:M Elvira:F'],
  'es-GQ': ['Spanish (Equatorial Guinea)', 'Javier:M Teresa:F'],
  'es-GT': ['Spanish (Guatemala)', 'Andres:M Marta:F'],
  'es-HN': ['Spanish (Honduras)', 'Carlos:M Karla:F'],
  'es-MX': ['Spanish (Mexico)', 'Dalia:F Jorge:M'],
  'es-NI': ['Spanish (Nicaragua)', 'Federico:M Yolanda:F'],
  'es-PA': ['Spanish (Panama)', 'Margarita:F Roberto:M'],
  'es-PE': ['Spanish (Peru)', 'Alex:M Camila:F'],
  'es-PR': ['Spanish (Puerto Rico)', 'Karina:F Victor:M'],
  'es-PY': ['Spanish (Paraguay)', 'Mario:M Tania:F'],
  'es-SV': ['Spanish (El Salvador)', 'Lorena:F Rodrigo:M'],
  'es-US': ['Spanish (United States)', 'Alonso:M Paloma:F'],
  'es-UY': ['Spanish (Uruguay)', 'Mateo:M Valentina:F'],
  'es-VE': ['Spanish (Venezuela)', 'Paola:F Sebastian:M'],
  'et-EE': ['Estonian (Estonia)', 'Anu:F Kert:M'],
  'fa-IR': ['Persian (Iran)', 'Dilara:F Farid:M'],
  'fi-FI': ['Finnish (Finland)', 'Harri:M Noora:F'],
  'fil-PH': ['Filipino (Philippines)', 'Angelo:M Blessica:F'],
  'fr-BE': ['French (Belgium)', 'Charline:F Gerard:M'],
  'fr-CA': ['French (Canada)', 'Thierry:M Antoine:M Jean:M Sylvie:F'],
  'fr-CH': ['French (Switzerland)', 'Ariane:F Fabrice:M'],
  'fr-FR': ['French (France)', 'Yvette:F Yves:M'],
  'ga-IE': ['Irish (Ireland)', 'Colm:M Orla:F'],
  'gl-ES': ['Galician', 'Roi:M Sabela:F'],
  'gu-IN': ['Gujarati (India)', 'Dhwani:F Niranjan:M'],
  'he-IL': ['Hebrew (Israel)', 'Avri:M Hila:F'],
  'hi-IN': ['Hindi (India)', 'Madhur:M Swara:F'],
  'hr-HR': ['Croatian (Croatia)', 'Gabrijela:F Srecko:M'],
  'hu-HU': ['Hungarian (Hungary)', 'Noemi:F Tamas:M'],
  'id-ID': ['Indonesian (Indonesia)', 'Ardi:M Gadis:F'],
  'is-IS': ['Icelandic (Iceland)', 'Gudrun:F Gunnar:M'],
  'it-IT': ['Italian (Italy)', 'GiuseppeMultilingual:M Diego:M Elsa:F Isabella:F'],
  'iu-Cans-CA': ['Inuktitut (Syllabics, Canada)', 'Siqiniq:F Taqqiq:M'],
  'iu-Latn-CA': ['Inuktitut (Latin, Canada)', 'Siqiniq:F Taqqiq:M'],
  'ja-JP': ['Japanese (Japan)', 'Keita:M Nanami:F'],
  'jv-ID': ['Javanese (Indonesia)', 'Dimas:M Siti:F'],
  'ka-GE': ['Georgian (Georgia)', 'Eka:F Giorgi:M'],
  'kk-KZ': ['Kazakh (Kazakhstan)', 'Aigul:F Daulet:M'],
  'km-KH': ['Khmer (Cambodia)', 'Piseth:M Sreymom:F'],
  'kn-IN': ['Kannada (India)', 'Gagan:M Sapna:F'],
  'ko-KR': ['Korean (Korea)', 'HyunsuMultilingual:M InJoon:M SunHi:F'],
  'lo-LA': ['Lao (Laos)', 'Chanthavong:M Keomany:F'],
  'lt-LT': ['Lithuanian (Lithuania)', 'Leonas:M Ona:F'],
  'lv-LV': ['Latvian (Latvia)', 'Everita:F Nils:M'],
  'mk-MK': ['Macedonian (North Macedonia)', 'Aleksandar:M Marija:F'],
  'ml-IN': ['Malayalam (India)', 'Midhun:M Sobhana:F'],
  'mn-MN': ['Mongolian (Mongolia)', 'Bataa:M Yesui:F'],
  'mr-IN': ['Marathi (India)', 'Aarohi:F Manohar:M'],
  'ms-MY': ['Malay (Malaysia)', 'Osman:M Yasmin:F'],
  'mt-MT': ['Maltese (Malta)', 'Grace:F Joseph:M'],
  'my-MM': ['Burmese (Myanmar)', 'Nilar:F Thiha:M'],
  'nb-NO': ['Norwegian (Bokmål Norway)', 'Finn:M Pernille:F'],
  'ne-NP': ['Nepali (Nepal)', 'Hemkala:F Sagar:M'],
  'nl-BE': ['Dutch (Belgium)', 'Arnaud:M Dena:F'],
  'nl-NL': ['Dutch (Netherlands)', 'Colette:F Fenna:F Maarten:M'],
  'pl-PL': ['Polish (Poland)', 'Marek:M Zofia:F'],
  'ps-AF': ['Pashto (Afghanistan)', 'GulNawaz:M Latifa:F'],
  'pt-BR': ['Portuguese (Brazil)', 'ThalitaMultilingual:F Antonio:M Francisca:F'],
  'pt-PT': ['Portuguese (Portugal)', 'Duarte:M Raquel:F'],
  'ro-RO': ['Romanian (Romania)', 'Alina:F Emil:M'],
  'ru-RU': ['Russian (Russia)', 'Dmitry:M Svetlana:F'],
  'si-LK': ['Sinhala (Sri Lanka)', 'Sameera:M Thilini:F'],
  'sk-SK': ['Slovak (Slovakia)', 'Lukas:M Viktoria:F'],
  'sl-SI': ['Slovenian (Slovenia)', 'Petra:F Rok:M'],
  'so-SO': ['Somali (Somalia)', 'Muuse:M Ubax:F'],
  'sq-AL': ['Albanian (Albania)', 'Anila:F Ilir:M'],
  'sr-RS': ['Serbian (Serbia)', 'Nicholas:M Sophie:F'],
  'su-ID': ['Sundanese (Indonesia)', 'Jajang:M Tuti:F'],
  'sv-SE': ['Swedish (Sweden)', 'Mattias:M Sofie:F'],
  'sw-KE': ['Swahili (Kenya)', 'Rafiki:M Zuri:F'],
  'sw-TZ': ['Swahili (Tanzania)', 'Daudi:M Rehema:F'],
  'ta-IN': ['Tamil (India)', 'Pallavi:F Valluvar:M'],
  'ta-LK': ['Tamil (Sri Lanka)', 'Kumar:M Saranya:F'],
  'ta-MY': ['Tamil (Malaysia)', 'Kani:F Surya:M'],
  'ta-SG': ['Tamil (Singapore)', 'Anbu:M Venba:F'],
  'te-IN': ['Telugu (India)', 'Mohan:M Shruti:F'],
  'th-TH': ['Thai (Thailand)', 'Niwat:M Premwadee:F'],
  'tr-TR': ['Turkish (Turkey)', 'Emel:F Ahmet:M'],
  'uk-UA': ['Ukrainian (Ukraine)', 'Ostap:M Polina:F'],
  'ur-IN': ['Urdu (India)', 'Gul:F Salman:M'],
  'ur-PK': ['Urdu (Pakistan)', 'Asad:M Uzma:F'],
  'uz-UZ': ['Uzbek (Uzbekistan)', 'Madina:F Sardor:M'],
  'vi-VN': ['Vietnamese (Vietnam)', 'HoaiMy:F NamMinh:M'],
  'zh-CN': ['Chinese (Mainland)', 'Xiaoxiao:F Xiaoyi:F Yunjian:M Yunxi:M Yunxia:M Yunyang:M'],
  'zh-CN-liaoning': ['Chinese (Northeastern Mandarin)', 'Xiaobei:F'],
  'zh-CN-shaanxi': ['Chinese (Zhongyuan Mandarin Shaanxi)', 'Xiaoni:F'],
  'zh-HK': ['Chinese (Hong Kong SAR)', 'HiuGaai:F HiuMaan:F WanLung:M'],
  'zh-TW': ['Chinese (Taiwan)', 'HsiaoChen:F YunJhe:M HsiaoYu:F'],
  'zu-ZA': ['Zulu (South Africa)', 'Thando:F Themba:M'],
};
const MULTI = ['en-US-AndrewMultilingualNeural:M', 'en-US-BrianMultilingualNeural:M', 'en-AU-WilliamMultilingualNeural:M', 'it-IT-GiuseppeMultilingualNeural:M',
  'ko-KR-HyunsuMultilingualNeural:M', 'en-US-AvaMultilingualNeural:F', 'en-US-EmmaMultilingualNeural:F', 'pt-BR-ThalitaMultilingualNeural:F']
  .map(s => { const [name, g] = s.split(':'); return { name, gender: g === 'F' ? 'female' : 'male', multilingual: true }; });

const voicesOf = (loc) => (LOCALES[loc]?.[1] || '').split(' ').filter(Boolean)
  .map(s => { const [n, g] = s.split(':'); return { name: `${loc}-${n}Neural`, gender: g === 'F' ? 'female' : 'male', ...(/Multilingual$/.test(n) ? { multilingual: true } : {}) }; });
// 'bg', 'bg-BG', 'bg_bg' → the locale we have ('bg-BG'), else DEFAULT_LANG
export function normLang(lang) {
  const s = String(lang || '').replace('_', '-');
  if (LOCALES[s]) return s;
  const exact = Object.keys(LOCALES).find(l => l.toLowerCase() === s.toLowerCase());
  if (exact) return exact;
  const base = s.split('-')[0].toLowerCase();
  const pref = { en: 'en-US', es: 'es-ES', pt: 'pt-BR', zh: 'zh-CN', fr: 'fr-FR', de: 'de-DE', ar: 'ar-SA' }[base];
  return pref || Object.keys(LOCALES).find(l => l.split('-')[0] === base) || DEFAULT_LANG;
}
export const langBase = (lang) => normLang(lang).split('-')[0];
// plain code-unit order (no localeCompare: the phone's Node has no ICU, and the list must read the same everywhere)
export function ttsLanguages() {
  return Object.entries(LOCALES).map(([code, [name, v]]) => ({ code, name, voices: v.split(' ').length }))
    .sort((a, b) => (b.code === DEFAULT_LANG) - (a.code === DEFAULT_LANG) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
export function voicesFor(lang) {
  const loc = normLang(lang), base = loc.split('-')[0];
  const own = [...voicesOf(loc), ...Object.keys(LOCALES).filter(l => l !== loc && l.split('-')[0] === base).flatMap(voicesOf)];
  const seen = new Set(own.map(v => v.name));
  return [...own, ...MULTI.filter(v => !seen.has(v.name))];
}

// ---- one unit's voice ------------------------------------------------------------------------------------------
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
const roll = (key, salt, n) => fnv(`${key}:${salt}`) % n;
const FEMALE = /\b(queen|princess|priestess|sorceress|enchantress|witch|huntress|matron|maiden|lady|mistress|siren|banshee|harpy|dryad|nymph|valkyrie|amazon|medusa|gorgon|succubus|nun|abbess|mother|sister|daughter|wife|widow|countess|duchess|empress|goddess|seeress|oracle)\b/i;
const MALE = /\b(king|prince|lord|priest|monk|wizard|warlock|sorcerer|sorceror|father|brother|son|duke|count|baron|emperor|god|master|chieftain|khan)\b/i;
const BEAST = /\b(dog|wolf|hound|bear|boar|beast|golem|dragon|dragonliche|drake|wyrm|wyvern|serpent|spider|rat|bat|firebat|troll|ogre|giant|behemoth|basilisk|hydra|cryohydra|pyrohydra|minotaur|gargoyle|elemental|horror|abomination|colossus|titan|grond|elephant|nightmare|salamander|slime|spore|gazer|treant|oakman|ironbark|ghoul|zombie|husk|scarab|scorpion|ant|tyrannosaurus|triceratops|griffon|pterodactyl|gnoll|cyclops|yeti|reaper|eagle|hawk|pegasus|phoenix|dragonfly|wasp|unicorn|camel|cow|goose|penguin|seal|sheep|turtle|skeleton|wraith|wight)\b/i;
// engines (a WBC3 siege unit): no voice of their own — the crew's bark
const SIEGE = /\b(ballista|catapult|battering ram|cannon|hellbore|firebomb|gobshooter)\b/i;
// sneaky (rogues, assassins, stalkers, spiders) → slower, lower, quieter; user 2026-12-07 "the sneaky rogue intimidating voice"
const SNEAKY = /\b(assassin|stalker|shadow|spider|rogue|thief|cutpurse|spy|fence|blackguard|cultist|witch|night|shade)\b/i;
// child voices only for the small / young (en-US Ana, en-GB Maisie are children)
const CHILD = new Set(['en-US-AnaNeural', 'en-GB-MaisieNeural']);
const SMALL = /\b(imp|sprite|pixie|faerie|fairy|gnome|goblin|kobold|halfling|child|boy|girl|squire|apprentice|runner|leprechaun|quasit|wisp|spriggan)\b/i;
// a WBC3 race folder ('Dark Elves') → the GameModels race id ('race_dark_elves'); '' for the no-race groups
export const raceKeyOf = (r) => (r && r !== 'none' ? `race_${String(r).toLowerCase().replace(/[^a-z]+/g, '_')}` : '');
// race → [pitch Hz, rate %, the English accents it prefers]
// (2026-12-08 "they all use the same voice": the deep races were −10..−16 Hz on top of a deep style, so a whole daemon
// village sat at −18..−32 — halved; only the beast body and old age still pull a unit really deep)
const RACE = {
  race_barbarians: [-3, 4, ['en-AU', 'en-NZ', 'en-GB']], race_dwarves: [-5, -4, ['en-GB', 'en-IE']], race_dark_dwarves: [-6, -4, ['en-GB', 'en-IE']],
  race_minotaurs: [-8, -6, ['en-US', 'en-ZA']], race_orcs: [-5, 2, ['en-ZA', 'en-AU']], race_daemons: [-5, -4, ['en-GB']],
  race_undead: [-6, -10, ['en-GB']], race_plaguelords: [-5, -8, ['en-GB', 'en-IE']], race_ssrathi: [-2, -8, ['en-IN', 'en-GB']],
  race_swarm: [10, 12, ['en-US']], race_fey: [12, 8, ['en-IE', 'en-GB']], race_wood_elves: [5, -4, ['en-IE', 'en-GB']],
  race_high_elves: [4, -6, ['en-GB']], race_dark_elves: [0, -4, ['en-GB']], race_empire: [0, 0, ['en-GB', 'en-US']], race_knights: [-2, -2, ['en-GB']],
};
// unit role (GameModels npcs[].role) → [pitch Hz, rate %]
const ROLE = {
  guard: [-3, -4], fighter: [-3, 0], mercenary: [-2, 2], ambusher: [-3, -6, -15], trap_seeker: [0, 4, -5], wanderer: [0, 4], trader: [2, 8], diplomat: [1, 4],
  storyteller: [0, -8], wizard: [-1, -8], healer: [2, -6], quest_giver: [0, -4], smith: [-4, -2], builder: [-3, 2], engineer: [-1, 4],
  dragon: [-25, -15], siege: [-10, -10], villager: [0, 0],
};
// GameModels personas[].temper — heard in the pace (2026-12-08: was −6..+10 %, lost under the style; now the volatile
// one rushes and rises, the touchy one is clipped and higher, the calm one slow and low)
const TEMPER = { calm: [-4, -12], volatile: [6, 16], touchy: [8, 6] };
// [re, pitch Hz, rate %, volume %]
const TRAIT = [[/cold|grim|stern|dour|menacing|ruthless|sadistic|cruel/, -4, -6, -5], [/cheer|jovial|playful|merry|witty|bubbly/, 4, 5, 0], [/patient|wise|serene|gentle/, 0, -4, 0],
  [/nervous|anxious|eager|restless|greedy/, 2, 6, 0], [/proud|boastful|domineer|arrogant/, -2, -2, 5], [/cunning|sly|sneak|shrewd|scheming|devious|secretive|treacher|disloyal/, -3, -6, -15]];
const clamp = (x, a, b) => Math.max(a, Math.min(b, Math.round(x)));
// The personality must be HEARD (user 2026-12-07 on the phone: "always the standard female and male English voices,
// no personality"): the tables above are relative; their sum is scaled by these before the seeded jitter.
const PITCH_GAIN = 1.7, RATE_GAIN = 1.5;
const SOFT = (x, m) => m * Math.tanh(x / m);   // a soft limit: near ±m it bends instead of cutting off
// A unit's gender from its name (the generator records none; user 2026-12-07: Hilda spoke as a man): a title first, then
// the given name (the first word before a comma) — fantasy given names ending -a / -ia / -elle / -wen … read female,
// a hard consonant male; anything else null (the caller seeds it).
// Given names the endings misread or leave open (user 2026-12-08: "Maud, Castellan of Dawnhelm" spoke as a man) — the
// GameModels race name lists (races.*.person_names) checked one by one; a name in neither set falls to the endings.
const GIVEN_F = new Set('maud sigrun lilit mab gwyneth briallen lirien isolde brienne ilse lotte bryony nettle mirael tauriel pasiph sable merethyl xullrae elaine rowena morwen griselda'.split(' '));
const GIVEN_M = new Set('asa ketil ulf abraxas belial malphas moloch orobas valac borri nori aldric hugo odo alaric cedric lancel percival brontes cretos gorros kharos thoros lugdush azrael bane cael valandil orinel arwel ithriel sabal vhondryl rilros'.split(' '));
const F_END = /(a|ia|ie|ine|elle|ette|wen|wyn|lyn|ynn|ith|ra|ssa|is|ys|ah)$/i, M_END = /([bdgkmnrtvxz]|ck|th|on|or|ur|us|ar|in|im|ek|ik|ok)$/i;
export function genderOfName(name, { creature = false } = {}) {   // creature: only a title counts ("Rakewalk Gargantuan" is no given name)
  const n = String(name || '');
  if (FEMALE.test(n)) return 'female';
  if (MALE.test(n)) return 'male';
  const first = (n.split(',')[0].trim().split(/\s+/)[0] || '').replace(/[^A-Za-z'-]/g, '');
  if (creature && !n.includes(',')) return null;
  if (GIVEN_F.has(first.toLowerCase())) return 'female';
  if (GIVEN_M.has(first.toLowerCase())) return 'male';
  if (first.length < 3 || /^(the|of|old|young|big|little)$/i.test(first)) return null;
  if (F_END.test(first)) return 'female';
  if (M_END.test(first)) return 'male';
  return null;
}
// ---- the voice's style (user 2026-12-07: "the intimidating angry one, the trembling coward, the sneaky bastard, the
// wise one, the young one, the old one, female sexy, female funny … all based on the personality of the NPC generated,
// and its race and unit type"). One style per unit: the 8B profile's voice.style when it gave one, else from its
// personality (GameModels persona traits / temper), its courage and age (team-talk.mjs unitFacts), its unit type and
// name. Each style has its own voices (the free Edge voices take no speaking styles, so the voice itself and the
// prosody carry it) and a way of saying the text (voiceText: the coward stammers, the sneaky one trails off …).
export const VOICE_STYLES = ['angry', 'coward', 'sneaky', 'wise', 'young', 'old', 'sexy', 'funny', 'noble', 'beast', 'dim', 'plain'];   // dim: 2026-12-08
// [pitch Hz, rate %, volume %, male voices, female voices] — en-US / en-GB names; another language keeps the prosody
const STYLE = {
  angry:  [-4, 8, 10, ['en-US-GuyNeural', 'en-US-ChristopherNeural', 'en-GB-ThomasNeural'], ['en-US-MichelleNeural', 'en-GB-SoniaNeural']],
  coward: [12, 16, -12, ['en-US-EricNeural', 'en-US-SteffanNeural'], ['en-GB-LibbyNeural', 'en-US-JennyNeural']],
  sneaky: [-4, -12, -22, ['en-GB-RyanNeural', 'en-US-EricNeural'], ['en-GB-SoniaNeural', 'en-US-AriaNeural']],
  wise:   [-2, -10, 0, ['en-GB-ThomasNeural', 'en-US-RogerNeural'], ['en-GB-SoniaNeural', 'en-IE-EmilyNeural']],
  young:  [8, 8, 0, ['en-US-AndrewNeural', 'en-US-BrianNeural'], ['en-US-AvaNeural', 'en-US-EmmaNeural']],
  old:    [-12, -15, -5, ['en-US-RogerNeural', 'en-GB-ThomasNeural'], ['en-GB-SoniaNeural', 'en-US-MichelleNeural']],
  sexy:   [-2, -10, -8, ['en-US-AndrewNeural', 'en-US-BrianNeural'], ['en-US-AvaNeural', 'en-US-EmmaNeural', 'en-US-AriaNeural']],
  funny:  [12, 12, 5, ['en-US-BrianNeural', 'en-AU-WilliamMultilingualNeural'], ['en-US-JennyNeural', 'en-AU-NatashaNeural', 'en-IE-EmilyNeural']],
  noble:  [0, -3, 5, ['en-GB-RyanNeural', 'en-GB-ThomasNeural'], ['en-GB-SoniaNeural', 'en-US-AriaNeural']],
  dim:    [-4, -22, 0, ['en-US-EricNeural', 'en-US-SteffanNeural', 'en-AU-WilliamMultilingualNeural'], ['en-US-JennyNeural', 'en-AU-NatashaNeural']],   // slow, flat, a step behind (2026-12-08)
  beast:  [-28, -16, 10, ['en-US-GuyNeural', 'en-US-ChristopherNeural', 'en-US-RogerNeural', 'en-IE-ConnorNeural', 'en-ZA-LukeNeural'], ['en-US-MichelleNeural']],
  plain:  [0, 0, 0, [], []],
};
const ST_TRAIT = [   // persona traits → style (GameModels' 16 personas), the first match wins
  [/\b(dim|dull|simple|slow-witted|stupid|dense|oafish|thick|witless)\b/, 'dim'],
  [/ruthless|domineer|sadistic|hot-headed|cruel|menacing|wrath|brutal|fierce/, 'angry'], [/cowardly|timid|fearful|craven/, 'coward'],
  [/charming|seduct|flirt|alluring|manipulative/, 'sexy'], [/cunning|secretive|shrewd|disloyal|sly|scheming|devious|treacher/, 'sneaky'],
  [/wise|serene|merciful|perceptive/, 'wise'], [/witty|playful|cheer|jovial|merry|fickle|bubbly/, 'funny'],
  [/resentful|grim|unforgiving|cold|bitter/, 'angry'], [/formal|exact|honou?rable|loyal|proud|dutiful|protective|traditional|practical/, 'noble'],
  [/idealistic|naive|free-spirited|impulsive|eager/, 'young'],
];
// No personality to go by (a hero, a team ally, a default character — user 2026-12-07: "a general fix", every unit
// type and race heard, not only the Troll): the unit type (its WBC3 unit / title) gives the style, then its race.
// The first match wins; a persona's traits / temper and the 8B's choice still come first.
const ST_UNIT = [
  [/\b(ogre|zombie|cyclops|hill giant|ghoul|troglodyte|brute|oaf|husk)\b/i, 'dim'],   // a step behind (2026-12-08: "some voices sound like a dumb person")
  [/\b(succubus|siren|sylph|ice maiden|dryad|nymph)\b/i, 'sexy'],
  [/\b(goblin|kobold|imp|quasit|pixie|sprite|leprechaun|spriggan|wisp|gnome|halfling|jester)\b/i, 'funny'],
  [/\b(chameleon|naga|snakeman|vampire|iriki|dark archer|dark elf|dark rider|kobold sniper)\b/i, 'sneaky'],
  [/\b(barbarian|berserker|warlord|reaver|thrall|tempest|orc|daemon|balora|kargoth|gornak|doom knight|slayer knight|axe thrower|dark infantry|bane|antharg|scorpionman|lizard rider|melkor|harpy)\b/i, 'angry'],
  [/(mage|sorcer|mystic|druid|runelord|shaman|priest|summoner|liche|forestmaster|archon|sirian|wizard|sage|oracle|lion throne|ancient|seer)/i, 'wise'],
  [/\b(squire|apprentice|runner|page|novice)\b/i, 'young'],
  [/\b(peasant|serf|villager)\b/i, 'coward'],
  [/\b(banshee|husk|hermit|elder)\b/i, 'old'],
  [/(knight|champion|guard|lord|king|queen|hero|longbow|swordsman|halberdier|pikeman|archer|rider|warden|khazrimi|inquisitor|engineer|smith|mercenary|empire|infantry|crossbow|lunarion|khalid|hunter)/i, 'noble'],
];
// a race's own manner, the last word (GameModels race ids)
const ST_RACE = {
  race_orcs: 'angry', race_barbarians: 'angry', race_minotaurs: 'angry', race_daemons: 'angry',
  race_dark_elves: 'sneaky', race_ssrathi: 'sneaky', race_swarm: 'sneaky',
  race_high_elves: 'noble', race_knights: 'noble', race_empire: 'noble', race_dwarves: 'noble', race_dark_dwarves: 'angry',
  race_wood_elves: 'wise', race_fey: 'funny', race_undead: 'old', race_plaguelords: 'old',
};
// The style MIX (user 2026-12-07: "a combined one — the unit type Troll, the 8B personality, race Orc, temper angry …
// take all of them into account"): every source votes for styles with a weight; the voice blends the top three
// (voiceFor: prosody = the weighted mean of their pitch / rate / volume; the leader picks the voice and the way of
// speaking, the second adds its manner). Weights: a beast / engine body 4 (a Troll stays deep whatever else), the
// 8B's own choice 3, the unit type 3 (user 2026-12-07: "use more the unit type"), each persona trait 2.5, its courage / age 2–3, a sneaky name 1.5, temper and
// race 1. Nothing at all → plain.
const VW = { body: 4, from8B: 3, trait: 2.5, unit: 3, courage: 3, cautious: 1, age: 2, name: 1.5, temper: 1, race: 1, creature: 3 };
const TEMPER_ST = { volatile: ['angry', 1], touchy: ['angry', 0.5], calm: ['wise', 1] };
export function voiceMix(who = {}) {
  const h = who.hint || {}, role = String(who.role || ''), unit = String(who.unit || ''), name = `${who.name || ''} ${unit}`.trim();   // the unit type (a WBC3 look: Troll) counts like the name
  const traits = (who.persona?.traits || []).join(' ').toLowerCase(), m = {};
  const add = (st, w) => { if (st && w > 0) m[st] = (m[st] || 0) + w; };
  if (role === 'dragon' || role === 'siege' || BEAST.test(name) || SIEGE.test(unit)) add('beast', VW.body);
  else if (role === 'creature') add(SMALL.test(name) ? 'funny' : SNEAKY.test(name) ? 'sneaky' : Number(who.life) >= 7 ? 'beast' : 'angry', VW.creature);   // a monster: hostile by nature
  if (VOICE_STYLES.includes(h.style)) add(h.style, VW.from8B);   // the 8B's own choice for this personality
  // who.shade (2026-12-08): the GameModels voice behaviour's votes — the personality's styles, the race's, the temper's —
  // stand in for the three tables below (kept only for a unit published without one: an older peer, no catalog)
  const sh = who.shade && Array.isArray(who.shade.votes) ? who.shade : null;
  if (sh) for (const [st, w] of sh.votes) add(VOICE_STYLES.includes(st) ? st : '', Number(w) || 0);
  if (!sh) for (const [re, st] of ST_TRAIT) if (re.test(traits)) add(st, VW.trait);
  add((ST_UNIT.find(([re]) => re.test(name)) || [])[1], VW.unit);
  if (SNEAKY.test(name)) add('sneaky', VW.name);
  const tp = !sh && TEMPER_ST[who.persona?.temper]; if (tp) add(tp[0], tp[1] * VW.temper);
  if (!sh) add(ST_RACE[who.race], VW.race);
  if (h.courage === 'cowardly') add('coward', VW.courage); else if (h.courage === 'cautious') add('coward', VW.cautious);
  if (h.age === 'old') add('old', VW.age); else if (h.age === 'young') add('young', VW.age);
  if (who.gender === 'male' && m.sexy) { add('sneaky', m.sexy); delete m.sexy; }   // the male tempter purrs less, schemes more
  if (who.gender === 'female' && m.young && /free-spirited|impulsive|passionate|vain/.test(traits) && h.age !== 'young') add('sexy', m.young);   // the free spirit, grown
  const order = VOICE_STYLES;   // ties: the list order (a fixed, device-independent answer)
  const top = Object.entries(m).sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0])).slice(0, 3);
  if (!top.length) return [{ style: 'plain', w: 1 }];
  const sum = top.reduce((s, [, w]) => s + w, 0);
  return top.map(([style, w]) => ({ style, w: Math.round((w / sum) * 100) / 100 }));
}
// the leading style of the mix (what the click lines and the old callers want)
export const voiceStyle = (who = {}) => voiceMix(who)[0].style;
// how the style says a line (speech only — the balloon keeps the text as written); `also` = the mix's second style,
// which adds its own touch (a growl, a stammer, a trailing off, a laugh) unless it clashes with the leader's
export function voiceText(text, style, n = 0, also = '') {
  let t = String(text || '').trim();
  if (!t) return t;
  if (style === 'coward') {   // the trembling one: a stammered first word, breaths between clauses
    t = t.replace(/^([A-Za-z])([a-z']*)/, (m, a, b) => `${a}-${a.toLowerCase()}${b}…`).replace(/, /g, '… ').replace(/…[,…]+/g, '…');
  } else if (style === 'sneaky' || style === 'sexy') {   // trails off
    t = t.replace(/, /g, '… ').replace(/\.(\s|$)/g, '…$1');
  } else if (style === 'angry' || style === 'beast') {   // barked
    t = t.replace(/\.(\s|$)/g, '!$1');
    if (style === 'beast' && n % 2 === 0) t = `Hrrr… ${t}`;
  } else if (style === 'wise' || style === 'old') {   // a pause after the first sentence
    t = t.replace(/([.!?])\s+/, '$1 … ');
  } else if (style === 'dim') {   // a step behind: an "uh", the first word said twice, slow clauses
    t = t.replace(/^([A-Za-z']+)(\s)/, (m, w, sp) => `${w}… ${w.toLowerCase()}${sp}`).replace(/, /g, '… uh… ');
    if (n % 2 === 0) t = `Uh… ${t}`;
  } else if (style === 'funny' && n % 3 === 0) t = `Ha! ${t}`;
  if (also && also !== style) {
    const barks = style === 'angry' || style === 'beast';
    if (also === 'beast' && n % 3 === 1 && !/^Hrrr/.test(t)) t = `Hrrr… ${t}`;
    else if (also === 'angry' && !barks) t = t.replace(/\.$/, '!');
    else if ((also === 'sneaky' || also === 'sexy') && !barks) t = t.replace(/, /g, '… ');
    else if ((also === 'sneaky' || also === 'sexy') && barks) t = t.replace(/!$/, '…');   // a growl that ends in a hiss
    else if (also === 'coward' && style !== 'coward') t = t.replace(/^([A-Za-z])([a-z']*)/, (m, a, b) => `${a}-${a.toLowerCase()}${b}`);
    else if (also === 'funny' && n % 4 === 2) t = `Heh. ${t}`;
    else if (also === 'dim' && n % 3 === 1) t = `Uh… ${t}`;
    else if ((also === 'wise' || also === 'old') && !barks) t = t.replace(/([.!?])\s+/, '$1 … ');
  }
  return t;
}
// what a unit says when clicked (one without talk: a monster, an enemy) — by its style
const CLICK = {
  angry: ['Back off, or bleed.', 'You dare stand before me?', 'One more step and you are dead.', 'What are you staring at?'],
  coward: ['P-please, I mean no harm!', 'Do not hurt me… please.', 'I was just leaving, I swear.', 'S-stay back!'],
  sneaky: ['You did not see me here.', 'Looking for something, friend?', 'Quiet now. Someone may be listening.', 'Everything has a price.'],
  wise: ['Patience. All roads end somewhere.', 'Hm. You walk with a heavy step.', 'Ask, and listen to the answer.', 'The land remembers everything.'],
  young: ['Hey! Over here!', 'Is it true you have seen the dragons?', 'I can fight, you know!', 'Where are you headed?'],
  old: ['Eh? Speak up, traveller.', 'In my day, the roads were safe.', 'My bones say a storm is coming.', 'Sit a while. Rest.'],
  sexy: ['Well, hello there, stranger.', 'Stay a while. I do not bite… much.', 'Such a brave one, aren’t you?', 'Looking for company?'],
  funny: ['Oh! You startled me. Again.', 'Nice hat. Is it a hat?', 'If you are lost, so am I!', 'Careful, the ground is pointy here.'],
  noble: ['Well met, traveller.', 'State your purpose, and be welcome.', 'Honour guides my hand.', 'We keep the peace here.'],
  beast: ['Grrraaah!', 'Hrrr… fresh meat.', 'Rrrrrh… leave, small one.', 'Grrrr… mine!'],
  dim: ['Uh… what?', 'Me… me hungry.', 'Huh? Who you?', 'Smash… smash now?'],
  plain: ['Hm?', 'Yes?', 'What do you want?', 'Safe travels.'],
};
export const clickLine = (style, n = 0) => { const L = CLICK[style] || CLICK.plain; return L[((n % L.length) + L.length) % L.length]; };
/**
 * who = { key, lang, race, role, name, unit, persona: {temper, traits[]}, life, hint: {gender, age, pitch, rate, courage, style} }
 *  unit  — the unit type (a WBC3 look's unit: 'Troll', 'Ice Maiden'): a beast, a small one, a title — like the name
 *  key   — stable per unit (dimension seed + home label): the same unit sounds the same on every device
 *  hint  — the unit's saved 8B personality voice (npc-mind profile `voice`), when there is one: its gender / age win
 */
export function voiceFor(who = {}) {
  const key = String(who.key || who.name || 'unit'), lang = normLang(who.lang), unit = String(who.unit || ''), name = `${who.name || ''} ${unit}`.trim();
  const role = String(who.role || ''), race = RACE[who.race] || [0, 0, []], h = who.hint || {};
  const beast = role === 'dragon' || BEAST.test(name) || SIEGE.test(unit), small = SMALL.test(name);
  // the unit type's title first ('Ice Maiden', 'Dwarf Lord'), then the given name
  const byName = (FEMALE.test(unit) ? 'female' : MALE.test(unit) ? 'male' : null) || genderOfName(String(who.name || ''), { creature: role === 'creature' || beast });
  // the name wins over a seeded hint (a unit's name says who it is); the 8B's profile voice (hint.from8B) wins over both
  // a beast / an engine is no beauty: male and deep whatever a seed said (user 2026-12-07: a dragon spoke as a lady)
  const gender = (h.from8B && (h.gender === 'female' || h.gender === 'male')) ? h.gender
    : beast && !FEMALE.test(name) ? 'male'   // a beast is no beauty, whatever its given name says (Kerstel the Troll)
    : byName || (role === 'siege' || role === 'creature' ? 'male' : h.gender === 'female' || h.gender === 'male' ? h.gender : roll(key, 'g', 2) ? 'female' : 'male');
  const mix = voiceMix({ ...who, gender }), style = mix[0].style, S = STYLE[style];
  // the mix's prosody: the weighted mean of its styles' pitch / rate / volume (the leader alone when it stands alone)
  const B = [0, 1, 2].map(i => mix.reduce((s, x) => s + STYLE[x.style][i] * x.w, 0));
  const sh = who.shade && Number.isFinite(who.shade.pitch) ? who.shade : null;   // the GameModels voice behaviour (race + personality + temper)
  const accents = sh && Array.isArray(sh.accents) && sh.accents.length ? sh.accents : race[2];
  let pitch = sh ? sh.pitch : race[0], rate = sh ? sh.rate : race[1], volume = sh ? Number(sh.volume) || 0 : 0;
  const r = ROLE[role]; if (r) { pitch += r[0]; rate += r[1]; volume += r[2] || 0; }
  if (SNEAKY.test(name)) { pitch -= 3; rate -= 6; volume -= 15; }
  const t = !sh && TEMPER[who.persona?.temper]; if (t) { pitch += t[0]; rate += t[1]; }
  const traits = (who.persona?.traits || []).join(' ').toLowerCase();
  if (!sh) for (const [re, p, q, vol] of TRAIT) if (re.test(traits)) { pitch += p; rate += q; volume += vol; }
  if (beast) { pitch -= 12; rate -= 6; }   // (2026-12-08: the beast body alone, no longer every unit of life ≥ 10 — a hero is no Troll)
  if (small) { pitch += 10; rate += 6; }
  if (h.age === 'old') { pitch -= 5; rate -= 10; } else if (h.age === 'young') { pitch += 5; rate += 5; }
  if (Number.isFinite(h.pitch)) pitch += h.pitch;
  if (Number.isFinite(h.rate)) rate += h.rate;
  // the style leads; race / role / temper / traits shade it (scaled down so two styles never meet in the middle)
  // (2026-12-07 "now they all sound the same": with every unit styled, style + race + role piled half of them on the
  // −35 Hz / −35 % floor — the style now weighs 0.7 and a soft limit (tanh) keeps them apart near the ends)
  // (2026-12-08 "confirm they differ by unit type, personality, race and temper": a Troll, a Goblin and an Archer of
  // one daemon all came out −24..−26 Hz — the style weighs 0.6 now and the unit's own shading (race, role, temper,
  // traits, age) counts in full, so changing any one of them is heard)
  pitch = B[0] * 0.6 + pitch; rate = B[1] * 0.6 + rate; volume = B[2] + volume * 0.6;
  // (2026-12-07 on the phone, an undead village + monsters: "everyone is using the default voice" — still a third of
  // the units bent onto −33..−35 Hz, where Guy / Christopher / Thomas / Ryan sound alike: the limit is 28 and the
  // seeded spread ±7, so a deep unit lands anywhere from −21 to −35 and its neighbour elsewhere)
  pitch = SOFT(pitch * PITCH_GAIN, 28); rate = SOFT(rate * RATE_GAIN, 28);
  pitch += roll(key, 'p', 13) - 6; rate += roll(key, 'r', 11) - 5;   // two units with the same personality still differ (±6 / ±5: the personality stays louder than the dice)
  rate += 10;   // everyone a little quicker (user 2026-12-07: a village of old / undead / beasts dragged at −13..−32 %)
  // English: the race's accents first. Other languages: the language's own voices (a native accent beats variety —
  // bg / ja then differ by rate and pitch); a multilingual voice only when the language has none of that gender.
  // which voice: seeded by the unit AND what it is (2026-12-08: the voice was the unit's key alone, so another unit
  // type, temper or personality kept the same speaker — now changing any of them may pick another one)
  const ck = `${key}|${unit}|${who.race || ''}|${who.persona?.temper || ''}|${traits}|${style}`;
  let pool = voicesFor(lang).filter(v => v.gender === gender && (small || h.age === 'young' || !CHILD.has(v.name)));
  if (langBase(lang) === 'en') {
    // The style's own voices are its colour, not the whole palette (user 2026-12-07 "now they all sound the same":
    // with every unit type styled, 160 units shared 13 voices, a third of them Thomas): a seeded 4 in 10 take the
    // style's voices (a race accent among them first), 3 in 10 the race's accents, the rest any native English
    // voice of that gender — the style still rides on the prosody and the way of speaking. A beast keeps to deep ones.
    const own = (gender === 'female' ? S[4] : S[3]).filter(n => (small || h.age === 'young' || !CHILD.has(n)));
    const mine = own.filter(n => accents.some(l => n.startsWith(`${l}-`)));
    const acc = pool.filter(v => accents.some(l => v.name.startsWith(`${l}-`)));
    const wide = pool.filter(v => (!v.multilingual || /^en-AU-/.test(v.name)) && /^en-(US|GB|IE|AU|NZ|CA|ZA|IN|KE|NG|PH|SG|HK|TZ)-/.test(v.name));   // (Australia's one man is a multilingual voice)   // all 14 English accents (2026-12-08), seeded — never by race
    const d = roll(ck, 'vp', 10), ownP = (mine.length ? mine : own).map(n => ({ name: n, gender }));
    // (2026-12-07 phone: 4 voices still covered 3 in 4 of the units — a beast now takes any native male 6 in 10, the
    // style's voices are 3 in 10 for everyone, the race's accents 4 in 10)
    if (style === 'beast') pool = d < 4 && ownP.length ? ownP : d < 6 && acc.length ? acc : wide.length ? wide : ownP.length ? ownP : pool;
    else if (ownP.length && d < 3) pool = ownP;
    else if (acc.length && d < 7) pool = acc;
    else if (wide.length) pool = wide;
    else if (ownP.length) pool = ownP;
  } else {
    const exact = pool.filter(v => v.name.startsWith(`${lang}-`)), own = pool.filter(v => !v.multilingual && v.name.startsWith(`${langBase(lang)}-`));
    if (exact.length) pool = exact; else if (own.length) pool = own;   // Spanish (Spain) sounds Spanish, not Colombian
  }
  if (!pool.length) pool = voicesFor(lang);
  const v = pool[roll(ck, `v:${lang}`, pool.length)];
  const also = mix[1]?.w >= 0.25 ? mix[1].style : '';
  // how the line moves and what it sounds through (2026-12-08): the speaker's published vfx, else the fallback table
  const vfx = vfxOk(who.vfx) || voiceFxOf(null, { style, also, name, key });
  return { voice: v.name, rate: clamp(rate, -35, 35), pitch: clamp(pitch, -35, 35), volume: clamp(volume, -25, 10), gender, style,
    also, mix: mix.map(x => `${x.style}:${x.w}`).join(','), arc: vfx.arc, fx: vfx.fx };
}

// The race's storyteller (user 2026-12-18: the comic text "that is not said either by you or the NPC should be using the
// Race story teller voice (Deep and charismatic and nice for the ear)"): one fixed narrator per race — a deep, warm male
// voice in the race's first English accent (Ryan / Brian / Eric are too light for it), unhurried, clean (no arc, no fx,
// no style tics); races that share a voice differ a little in pitch and pace. Other languages: a male voice of that
// language (its own locale first), seeded by the race.
const TELLER = { 'en-US': ['en-US-ChristopherNeural', 'en-US-AndrewNeural', 'en-US-GuyNeural'], 'en-GB': ['en-GB-ThomasNeural'],
  'en-IE': ['en-IE-ConnorNeural'], 'en-ZA': ['en-ZA-LukeNeural'], 'en-IN': ['en-IN-PrabhatNeural'], 'en-NZ': ['en-NZ-MitchellNeural'], 'en-AU': ['en-AU-WilliamMultilingualNeural'] };
export function storytellerVoice(race, lang) {
  const l = normLang(lang), rk = RACE[race] ? race : '', key = `teller:${rk || 'none'}`;
  let voice = '';
  if (langBase(l) === 'en') { const L = TELLER[(RACE[rk]?.[2] || ['en-US'])[0]] || TELLER['en-US']; voice = L[roll(key, 'v', L.length)]; }
  else {
    const men = voicesFor(l).filter(v => v.gender === 'male'), exact = men.filter(v => v.name.startsWith(`${l}-`)), own = men.filter(v => !v.multilingual && v.name.startsWith(`${langBase(l)}-`));
    const pool = exact.length ? exact : own.length ? own : men.length ? men : voicesFor(l);
    voice = pool[roll(key, `v:${l}`, pool.length)]?.name || 'en-US-ChristopherNeural';
  }
  return { voice, rate: -6 + roll(key, 'r', 5), pitch: -13 + roll(key, 'p', 6), volume: 5, gender: 'male', style: 'narrator', also: '', mix: 'narrator:1', arc: null, fx: {} };
}

// ---- the line's arc and its sound effects (user 2026-12-08: "only the Hz varies — make some voices flickering, some
// accents, some sound like a dumb person, some speed talking and slow it down with variable Hz like a threatening …").
// The free Edge voice takes ONE prosody per request (tested 2026-12-08: several <prosody>, contour, <break>, <emphasis>
// all close the socket), so a line is said in pieces: arc = [[share of the words %, rate %, pitch Hz, volume %] …], each
// piece its own request on top of the voice's prosody (tts.mjs ttsCachedArc), joined into one mp3. fx is played on the
// listening device (main.js, Web Audio): trem [Hz, depth 0..1] a flicker, vib [Hz, cents] a quaver, drive 0..1 a
// growl, muffle Hz a low-pass, echo [delay s, feedback 0..1]. The table is GameModels data (beh_voice_std styles /
// units, user 2026-12-08: "before hardcoding … use the JsonLogic from the GameModels behaviour"); VFX_STD below is
// only the fallback for a peer without the catalog. The speaking unit resolves it once and publishes it (who.vfx).
export const VFX_STD = {
  styles: {
    angry:  { arc: [[60, 0, 0, 0], [40, -16, -12, 8]], fx: { drive: 0.12 } },          // menacing: the end slows and drops
    coward: { arc: [[35, 14, 4, 0], [30, -12, 8, -6], [35, 22, 12, 0]], fx: { trem: [7, 0.35] } },   // rushes, stumbles, rushes; it shakes
    sneaky: { arc: [[55, 0, 0, 0], [45, -18, -8, -16]], fx: {} },                      // trails into a whisper
    wise:   { arc: [[70, 0, 0, 0], [30, -14, -4, 0]], fx: { echo: [0.12, 0.18] } },
    young:  { arc: [[50, 0, 0, 0], [50, 12, 6, 0]], fx: {} },                          // speeds up as it gets excited
    old:    { arc: [[50, 0, 0, 0], [50, -12, -4, -4]], fx: { vib: [5, 28] } },          // a quaver
    sexy:   { arc: [[60, 0, 0, 0], [40, -16, -6, -8]], fx: {} },
    funny:  { arc: [[40, 10, 8, 0], [30, -14, -6, 0], [30, 20, 12, 0]], fx: {} },      // up, down, up
    noble:  { arc: [[100, 0, 0, 0]], fx: {} },
    beast:  { arc: [[50, 0, 0, 0], [50, -12, -10, 6]], fx: { drive: 0.35, muffle: 2600 } },
    dim:    { arc: [[50, -6, 0, 0], [50, -18, -3, 0]], fx: {} },                        // slower and slower
    plain:  { arc: [[100, 0, 0, 0]], fx: {} },
  },
  units: [   // by the unit's name / type (regex, case-insensitive, explicit ranges only — the phone has no \p{})
    { match: 'wraith|ghost|spectre|specter|spirit|banshee|wisp|phantom|wight|shade|apparition|revenant', fx: { trem: [9, 0.45], vib: [6, 35], echo: [0.22, 0.35] } },
    { match: 'golem|elemental|gargoyle|construct|statue|colossus|treant', fx: { muffle: 1500, drive: 0.25, echo: [0.08, 0.2] } },
    { match: 'skeleton|lich|liche|zombie|mummy|ghoul|bone', fx: { vib: [4, 22], drive: 0.15 } },
    { match: 'daemon|demon|balor|balora|devil|fiend|hellbore', fx: { drive: 0.4, echo: [0.15, 0.3] } },
    { match: 'dragon|wyvern|wyrm|hydra', fx: { drive: 0.3, echo: [0.18, 0.25] } },
    { match: 'pixie|sprite|faerie|fairy|sylph|nymph', fx: { trem: [11, 0.18], echo: [0.06, 0.15] } },
  ],
};
const r2 = (x) => Math.round(x * 100) / 100;
function vfxOk(v) {   // a published vfx, checked (a peer's data): arc rows of 4 numbers, fx of known keys
  if (!v || !Array.isArray(v.arc) || !v.arc.length || v.arc.length > 4 || v.arc.some(a => !Array.isArray(a) || a.length !== 4 || a.some(x => !Number.isFinite(x)))) return null;
  return { arc: v.arc.map(a => [clamp(a[0], 1, 100), clamp(a[1], -40, 40), clamp(a[2], -40, 40), clamp(a[3], -30, 30)]), fx: fxOk(v.fx) };
}
function fxOk(f = {}) {
  const o = {}, pair = (p, a, b, c, d) => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [r2(Math.max(a, Math.min(b, p[0]))), r2(Math.max(c, Math.min(d, p[1])))] : null;
  if (!f || typeof f !== 'object') return o;
  const t = pair(f.trem, 1, 20, 0, 0.8); if (t) o.trem = t;
  const v = pair(f.vib, 1, 12, 0, 80); if (v) o.vib = v;
  const e = pair(f.echo, 0.03, 0.5, 0, 0.6); if (e) o.echo = e;
  if (Number.isFinite(f.drive) && f.drive > 0) o.drive = r2(Math.min(0.8, f.drive));
  if (Number.isFinite(f.muffle) && f.muffle > 0) o.muffle = Math.round(Math.max(400, Math.min(8000, f.muffle)));
  return o;
}
// the arc and fx of a speaker: its style's (the second style adds half its fx), its unit type's on top, all scaled by a
// seeded intensity 0.7..1.3 (two Wraiths flicker differently). table: the GameModels voice behaviour (styles / units),
// null → VFX_STD.
export function voiceFxOf(table, { style = 'plain', also = '', name = '', key = '' } = {}) {
  const T = table?.styles ? table : VFX_STD;
  const S = T.styles[style] || T.styles.plain || VFX_STD.styles.plain, A = also && also !== style ? T.styles[also] : null;
  let arc = Array.isArray(S.arc) && S.arc.length ? S.arc : [[100, 0, 0, 0]];
  const fx = {};
  for (const [k, v] of Object.entries(A?.fx || {})) fx[k] = Array.isArray(v) ? [v[0], v[1] / 2] : k === 'muffle' ? v : v / 2;
  Object.assign(fx, S.fx || {});
  for (const u of Array.isArray(T.units) ? T.units : []) {
    let re = null; try { re = new RegExp(`\\b(${String(u.match || '')})`, 'i'); } catch {}
    if (re && u.match && re.test(name)) { Object.assign(fx, u.fx || {}); if (Array.isArray(u.arc) && u.arc.length) arc = u.arc; }
  }
  const k = 0.7 + roll(key || name, 'fx', 7) / 10;
  for (const [n, v] of Object.entries(fx)) if (n !== 'muffle') fx[n] = Array.isArray(v) ? [v[0], v[1] * k] : v * k;
  return vfxOk({ arc: arc.map(a => [a[0], a[1] * k, a[2] * k, a[3] * k]), fx }) || { arc: [[100, 0, 0, 0]], fx: {} };
}
// what a speaking unit publishes (peer.mjs ttInfo → who.vfx): resolved once from its own who, in English (the arc and
// fx do not depend on the language)
export function voiceFxFor(table, who = {}) {
  const v = voiceFor({ ...who, vfx: null, lang: 'en-US' });
  return voiceFxOf(table, { style: v.style, also: v.also, name: `${who.name || ''} ${who.unit || ''}`.trim(), key: String(who.key || who.name || '') });
}
