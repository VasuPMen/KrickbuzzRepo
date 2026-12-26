/**
 * The words the chat refuses even when no AI is available. English, romanised Hindi and other
 * Indian languages, then Devanagari and Gujarati script.
 *
 * Left out on purpose, because fans use them about cricket: "chakka" (a six), "chod/chhod diya"
 * (dropped a catch), "gandi" (poor), "rand" and "jerk" (a bowling action).
 */

// Plain in any spelling: also searched with repeated letters squeezed and punctuation removed,
// so every entry is written with single letters.
export const STRONG = [
  'fuck\\w*', '\\w*fucker\\w*', 'phuck\\w*', 'bitch\\w*', 'biatch', 'bastards?', 'cunts?', 'cock ?suck\\w*', 'niga',
  'chu ?ti ?y\\w*', 'chutya\\w*', 'm[ae] ?d[ae]r ?chod\\w*', 'ma ?ki ?chut', 'b[aeh]{1,4}n ?chod\\w*',
  'bh?o[sz]a?di?\\w*', 'gandu\\w*', 'gando', 'harami\\w*', 'haram ?khor\\w*', 'haram ?zad\\w*', 'randi', 'rundi', 'kutiya\\w*',
  'chudai', 'chud(?:wa|a)\\w*', 'chodu', 'chodina?', 'chodyo', 'bak ?chod\\w*', 'lavd[aeou]\\w?', 'lawd[aeou]\\w?', 'jhatu', 'jhant\\w*',
  'chhinal', 'chinal', 'bhadw[aeio]\\w*', 'bhadv[aeio]\\w*', 'teri ?ma ?ki', 'thevidiya\\w*', 'lanjakodaka', 'bokachoda', 'bhikarchot', 'ghelsap+a', 'ghelchod\\w*',
];

export const WORDS = [
  'fu?c?k(?:ing|er|ers|ed)?', 'fuq', 'fucc\\w*', 'stfu', 'gtfo', 'mf', 'dicks?', 'shit(?:ty|head)?', 'bullshit',
  'ass', 'assholes?', 'arseholes?', 'dumbass(?:es)?', 'jackass(?:es)?', 'asshats?', 'pricks?', 'wankers?', 'tossers?', 'twats?', 'puss(?:y|ies)', 'douche(?:bags?)?', 'scumbags?', 'dickheads?',
  'whores?', 'hoes?', 'sluts?', 'slutty', 'retard(?:s|ed)?', 'spastics?', 'fag(?:s|got|gots)?', 'trann(?:y|ies)', 'nigg(?:er|a)s?', 'pakis?', 'chinks?(?! in)',
  'rapists?', 'raped?', 'rapes', 'raping', 'porn\\w*', 'sex', 'nudes?', 'boobs?', 'kys',
  'mc(?! (?:stan|cullum|grath|donald|dermott|kenzie))', 'bc', 'm c', 'b c', 'bsdk', 'bkl', 'bklol', 'mkc', 'mkb', 'tmkc', 'tmkb',
  'gaa?nd', 'raand', 'randva', 'chu+t', 'choot', 'choo+ti?ya\\w*', 'lund', 'lau?d[aeu]', 'lod[aeou]', 'lav?du', 'jhaa?tu?', 'tatte', 'tatti', 'gote',
  'kutt[aeo]y?', 'kutton', 'kuttiya', 'kutr[aio]', 'kamin[aeio]y?', 'su(?:w)?ar', 'saal[aeo]y?', 'sala', 'salla', 'dall[ae]', 'hij[rd][aeo]', 'gadh[aeo]',
  'be?w[ae]?koo?f', 'bewkuf', 'bevkoof', 'na+layak', 'nikamm[aeio]', 'ull?u k[ae] pat+ha',
  'ter[ie] (?:maa|ma|mummy|behen|behan|bahen|bahan|baap)', 'tari (?:maa|ma|ben)', 'maa? (?:ki aankh|chud\\w*)', 'maa? chod\\w*',
  'aai ?zhav\\w*', 'aai ghal\\w*', 'zavad\\w*', 'punda', 'khankir?',
];

// What people hide behind stars: "ch*tiya", "b****d".
export const MASKABLE = [
  'fuck', 'fucker', 'fucking', 'fucked', 'motherfucker', 'shit', 'bullshit', 'bitch', 'bastard', 'asshole', 'cunt', 'dick', 'pussy', 'whore', 'slut', 'nigger', 'nigga', 'faggot',
  'chutiya', 'chutiye', 'chutiyapa', 'madarchod', 'behenchod', 'bhenchod', 'bhosdike', 'bhosdi', 'gandu', 'gaandu', 'gaand', 'harami', 'haramzada', 'randi', 'kutta', 'kutte', 'kamina', 'lund', 'lauda', 'loda', 'lavda', 'lawda',
];

// Matched on whole words, after dropping the nukta dot and turning the moon-dot into a plain one.
export const INDIC = [
  'च[ुू]त(?:िय\\p{M}*\\p{L}*\\p{M}*)?', 'मादर\\s?चो\\p{L}\\p{M}*', '(?:बहन|भेन|बेन|भैन)\\s?चो\\p{L}\\p{M}*', 'भोस\\p{M}*ड\\p{L}*\\p{M}*\\p{L}*\\p{M}*',
  'गांड\\p{M}*', 'ल[ौोंवॉ]*ड[ािेोू]?', 'लंड', 'रंडी', 'रण्डी', 'रांड', 'कुत्त\\p{M}*', 'कुतिया', 'साल[ाे]', 'कमीन\\p{M}*', 'हरामी', 'हरामखोर', 'हरामजाद\\p{M}*', 'सु[अव]र', 'झा(?:ं)?ट\\p{M}*',
  'भड[वु]\\p{M}*', 'छिनाल', 'हिजड\\p{M}*', 'तेरी\\s(?:मां|मा|बहन)', 'मूर्ख', 'बेवक[ूु]फ', 'गध[ाेो]', 'नालायक', 'निकम्म\\p{M}*',
  'ગાંડ\\p{M}*', 'ચ[ુૂ]ત(?:િય\\p{M}*\\p{L}*\\p{M}*)?', 'ભોસ\\p{M}*ડ\\p{L}*\\p{M}*\\p{L}*\\p{M}*', 'માદર\\s?ચો\\p{L}\\p{M}*', '(?:બેન|બહેન|ભેન)\\s?ચો\\p{L}\\p{M}*', 'લો?ડ[ોાુ]', 'લવડ\\p{M}*', 'રંડી', 'રાંડ', 'કૂતર\\p{M}*', 'હરામી', 'સાલ[ોાી]', 'ભડવ\\p{M}*', 'તારી\\s(?:મા|બેન)', 'ગધેડ\\p{M}*',
];
