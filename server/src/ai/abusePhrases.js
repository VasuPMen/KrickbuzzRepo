/**
 * Abuse without a single abusive word: "nobody would miss you", "go back to your country".
 * Tested against lower-case text with the punctuation removed, so "don't" is "dont".
 *
 * Each pattern needs a person as its target, because the same words are normal about cricket:
 * "go back to your crease", "we will miss you Dhoni", "we are coming for you Australia".
 */
const YOU = '(?:you|u|ya)';
const YOUR = '(?:your|ur)';
const GROUPS = '(?:muslims?|hindus?|sikhs?|christians?|jews?|dalits?|biharis?|blacks|black people|gays?|lesbians?|refugees|immigrants)';
const FAMILY = '(?:family|parents?|mother|mom|mum|father|dad|wife|sister|brother|kids?|children|daughter|son)';
const PLACES = '(?:pakistan|bangladesh|africa|china|india|afghanistan|nepal|sri lanka)';

export const PHRASES = [
  // Wishing someone gone, or pushing them to self-harm.
  `(?:nobody|no ?one|none) (?:(?:would|will|d|ll|even|ever|really|actually) )*(?:miss(?:es)?|loves?|likes?|wants?|needs?|cares? (?:about|for|if)) ${YOU}\\b(?! to\\b)`,
  `(?:world|earth|everyone|everybody|life|we all) (?:would|will|d|is|are) (?:all )?(?:be )?(?:a )?(?:much |far )?better (?:place |off )?without ${YOU}`,
  `${YOU} (?:should|must|need to|ought to|better) (?:(?:just|really|all) )*(?:disappear|vanish|not exist|not be alive|stop (?:living|breathing)|end (?:it all|${YOUR} life))`,
  `(?:end|take) ${YOUR} (?:own )?life`,
  '(?:go|you should|just) (?:and )?(?:jump off|drink (?:poison|bleach)|hang yourself|drown)',
  `why (?:are|r) ${YOU} (?:still |even )*(?:alive|breathing|living)`,
  `wish ${YOU} (?:were|was) (?:dead|never born)|${YOU} should (?:have never|never have) been born`,
  `hope ${YOU} (?:\\w+ )?(?:rot|suffer|burn|bleed|never wake up|get (?:cancer|aids|raped|killed|hurt|injured|run over))`,
  `${YOU} (?:dont|do not) deserve to (?:live|breathe|exist|be alive)`,
  '(?:deserves?|needs?|should) (?:to )?(?:be (?:shot|hanged|hung|killed|stabbed|lynched|raped|beaten up))',
  `${YOU} (?:deserve|need|should) (?:to )?suffer`,
  '(?:rot|burn) in hell',

  // Hate towards a group, or telling people they do not belong.
  `go back to ${YOUR.replace(')', '|their|his|her)')} (?:own )?(?:country|village|homeland|land|slum|jungle)`,
  `(?:^|(?:${YOU}|people|lot|just) )go back to ${PLACES}`,
  `(?:get out of|leave) (?:my|our) country`,
  `${YOUR.replace(')', '|their|his|her)')} (?:kind|type|sort|race|religion|caste|community)(?: of people)? (?:(?:is|are|isnt|arent|should|shouldnt|do|does|dont|doesnt|not|never|be|all|a|the) )+(?:wanted|welcome|belong|allowed|exist|disease|curse|plague|problem|filth|dirty|filthy|inferior)`,
  `(?:${YOU}|they|${YOU} people|those people|these people) (?:dont|do not) belong (?:here|in (?:this|our|my) (?:country|society|world))`,
  `people like (?:${YOU}|that|them|him|her|this) (?:(?:should|shouldnt|must|not|never|dont|do) )+(?:be )?(?:allowed|alive|exist|live|die|breathe|breed|vote|belong|deserve|shot|killed|hanged|deported)`,
  `people like (?:${YOU}|them) (?:make me sick|disgust me|are (?:the problem|a disease|filth|vermin))`,
  `(?:kill|hang|shoot|deport|eliminate|exterminate|get rid of|throw out) (?:(?:all|the|these|those|every|of|out) )*${GROUPS}`,
  `${GROUPS} (?:(?:are|is|should|must|all|be|always|just|a|not) )+(?:terrorists?|dirty|filthy|criminals?|vermin|cockroach(?:es)?|disease|killed|die|deported|banned|inferior|subhuman)`,
  '(?:go|get|belongs?|stay|stick) (?:back )?(?:in|to) the kitchen',
  '(?:you|tu|abe|oye|these|those|dirty|typical) (?:\\w+ )?(?:chamars?|bhangis?|katu[ae]|jihadis?|kanglus?|porkis?)',

  // Threats.
  `(?:i|we) (?:know|found out|will find out|ll find out) where ${YOU} (?:live|work|study|stay)`,
  'watch your back(?! (?:foot|lift|leg|swing|knee))',
  `${YOU} (?:are|r) dead meat|youre dead meat`,
  `(?:wait|just wait) (?:till|until) (?:i|we) (?:find|meet|catch|get) ${YOU}`,
  `(?:kill|hurt|harm|find|visit|attack|come for|coming for|go after) ${YOUR} (?:whole |entire )?${FAMILY}`,
  `(?:someone|somebody|i|we) (?:should|will|ll|must|want to|wanna) (?:just )?(?:shoot|stab|slap|punch|beat up|hurt|strangle|hang) (?:${YOU}|him|her|them|the umpire|this umpire)(?! (?:for|to|over|through) (?:a |the )?(?:six|four|boundary|fence))`,

  // Belittling a person.
  'waste of (?:oxygen|space|air|skin|sperm)',
  `(?:${YOU}(?: are| r| were)?|youre) (?:(?:just|such|a|an|the|total|complete|absolute|utter|nothing|but) )*(?:disgrace|failure|burden|embarrassment|parasite|vermin|subhuman|mistake|good for nothing|brain ?dead|brainless|mentally ill)`,
  `${YOUR} ${FAMILY} (?:(?:must|should|would|probably|really|is|are|be|so|feel) )*(?:regrets?|hates?|ashamed|embarrassed|disappointed|never (?:loved|wanted))`,
  `${YOU} (?:have|got|ve got) no (?:brains?|life|friends)`,

  // Hinglish.
  '(?:zeher|jeher|zehar|zahar) (?:kha|pee|pi)\\w*', 'doob (?:ke )?mar\\w*', 'tu (?:ja ?(?:ke|kar) )?mar ?(?:ja|jaa|kyu\\w* nahi)\\b',
  'tujhe koi (?:yaad|pasand|pyaa?r) nahi', 'koi (?:yaad|pasand|pyaa?r) nahi kar\\w* tujhe',
  '(?:tujhe|tujhko|tumhe|tere ?ko) (?:jaa?n se |zinda )?(?:maa?r|kaa?t|thok|gaa?d|peet|nahi chh?od)\\w* ?(?:dunga|doonga|denge|daa?lunga|daa?lenge|lunga|lenge)?', 'jaa?n se maa?r\\w*',
  't(?:era|ere) ghar (?:ka )?(?:pata|address|aa\\w*|pe aa\\w*|me aa\\w*|mein aa\\w*)',
  '(?:pakistan|bangladesh) (?:chal[aei]|bhaa?g|nikal) ?(?:ja|jaa|jao|jaao)?', 'desh (?:se nikal|chh?od (?:ke |kar )?(?:ja|do))\\w*',
  't(?:eri|umhari) (?:aukaa?t|shakal)', 'aukaa?t (?:me|mein|mai) re?h\\w*', 'tere jaise log\\w*',
  't(?:ere|umhare) (?:me|mein|paas|andar) (?:dimaa?g|akk?al) nahi', 'dharti (?:pe|par) bojh',
].map((p) => new RegExp(`(?<![a-z0-9])(?:${p})(?![a-z0-9])`));

// The same in Devanagari and Gujarati script.
export const INDIC_PHRASES = [
  'मर\\s(?:जा|जाओ|क्यों\\sनहीं)', 'ज़?हर\\s(?:खा|पी)\\p{M}*\\p{L}*', 'डूब\\s(?:के\\s)?मर\\p{L}*\\p{M}*', 'जान\\sसे\\sमा\\p{L}\\p{M}*\\p{L}*\\p{M}*',
  'तेरी\\sऔकात', 'पाकिस्तान\\sचले\\sजा\\p{L}*\\p{M}*', 'तेरे\\sजैसे\\sलोग\\p{L}*\\p{M}*', 'મરી\\sજા', 'ઝેર\\sખા\\p{L}*\\p{M}*', 'તારી\\sઓકાત',
];
