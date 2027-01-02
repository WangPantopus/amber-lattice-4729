'use strict';

/**
 * Whether a person's own words ask for a reply to a customer, in English, Spanish, Chinese, Russian and Vietnamese.
 * reviewReply.js offers its card only then.
 *
 * True for words that make one ("post a reply") and for the act with whom it is for ("answer the last one"). "Answer me:
 * which orders are late?" asks Pantopus to answer, and "Which reviews have no reply?" asks about replies; neither is one.
 *
 * This reads whatever a person sends, before anything else may stop it, so its time must not depend on how the words are
 * put: a few sentences, the start of each, and polite openings taken off one at a time by plain comparison. No pattern here
 * holds an open-ended repeat; each either sits at the start of the words or looks for one of some words in a short piece.
 */

const MOST_SENTENCES = 12;
const MOST_LETTERS = 300;
const MOST_PARTS = 6;
const MOST_OPENINGS = 10;
/** How far after the verb the reply, or whom it is for, may be. */
const NEAR = 70;

// ─── The words ─────────────────────────────────────────────────────────────

const EN_ASKS = '(?:which|what|who|whom|when|where|why|how|whether)';
/** Words that make the sentence a request to Pantopus to answer: "answer me", "reply in Spanish", "answer this: …". */
const EN_TO_US = [
  /^ (?:to )?(?:in|with|only|just|by|me|us|my|mine|our|a question|questions?|messages?|(?:the |a |this |that )?(?:chat|email|phone)|which|what|who|whom|when|where|why|how|whether|if)(?![\w'])/,
  new RegExp(`^ (?:to )?(?:this|that|it) ?(?::|, ?${EN_ASKS})`),
];
const EN_REPLY_ACT = /^(?:reply|respond|write back)(?: (?:nicely|politely|kindly|briefly))?(?= to |$)/;

const ENGLISH = {
  openings: ['please', 'pls', 'ok', 'okay', 'yes', 'yeah', 'sure', 'hi', 'hey', 'hello', 'pantopus', 'and', 'then', 'now', 'so', 'also', 'great', 'perfect', 'thanks', 'thank you', 'next',
    'would you mind', 'do you mind', 'can you', 'could you', 'would you', 'will you', 'can we', 'could we', 'would we', 'will we', "let's", 'let us', 'help me to', 'help me',
    'i want to', 'i want you to', "i'd like to", "i'd like you to", 'i would like to', 'i would like you to', 'i need to', 'i need you to', 'you can', 'go ahead and', 'just', 'kindly', 'maybe'],
  // Making one: the verb, the reply after it, and what in between or after it says otherwise.
  make: [
    {
      verb: /^(?:re-?)?(?:draft(?:ing)?|writ(?:e|ing)(?: up)?|change|shorten|fix|improve|prepare|suggest|compose|word|phrase|post|publish|send|leave|add|create|make|generate|put together|come up with|think of|work on|do(?= an? | the | another )|try|start)(?![\w-])/,
      reply: /(?:^| )(?:repl(?:y|ies)|responses?|respond|answers?)(?![\w-])/,
      between: /(?:^| )(?:no|not|without|called|named)(?![\w'])/,
      after: [new RegExp(`^(?: to)? ?[:,-]? ?(?:${EN_ASKS}|is|are|do|does|did)(?![\\w'])`), / questions?(?!\w)/],
    },
    // "I need a reply for the bad review", "A short reply to it, please".
    {
      verb: /^(?:with |(?:get|give|(?:can|could) i (?:get|have)|i(?: want| need|'d (?:like|love)| would (?:like|love))|any ideas? for|how about|what about)(?: me| us)? )?(?:an?|the|one|another)(?= )/,
      reply: /(?:^| )reply(?![\w-])/, words: 4,
      between: /(?:^| )(?:no|not|without)(?![\w'])/,
      after: [/^ (?:rate|time|count)(?!\w)/, new RegExp(`^(?: to)? ?[:,-]? ?(?:${EN_ASKS}|is|are|do|does|did)(?![\\w'])`), / questions?(?!\w)/],
    },
    // An answer or a response only with whom it is for: "give me an answer" asks Pantopus.
    {
      verb: /^(?:with |(?:get|give|(?:can|could) i (?:get|have)|i(?: want| need|'d (?:like|love)| would (?:like|love))|any ideas? for|how about|what about)(?: me| us)? )?(?:an?|the|one|another)(?= )/,
      reply: /(?:^| )(?:response|answer)(?= (?:to|for) )/, words: 4,
      between: /(?:^| )(?:no|not|without)(?![\w'])/,
      after: [/^ (?:to|for) (?:me|us|my|mine|our|a question|questions?|which|what|who|whom|when|where|why|how|whether|if)(?![\w'])/, / questions?(?!\w)/],
    },
  ],
  // The act itself: anyone may be named after "reply to"; "answer" needs a review or its writer.
  act: [
    { verb: EN_REPLY_ACT, anyone: true, not: EN_TO_US },
    { verb: /^answer(?= )/, not: [...EN_TO_US, / questions?(?!\w)/] },
    { verb: /^(?:(?:tell|show) me |suggest )?(?:how|what) (?:to|(?:should|do|can|could|would|might|must) (?:i|we|you)) (?:best )?(?:reply|respond|write back)(?= to |$)/, anyone: true, not: EN_TO_US },
    { verb: /^(?:(?:tell|show) me |suggest )?(?:how|what) (?:to|(?:should|do|can|could|would|might|must) (?:i|we|you)) (?:best )?(?:say|write|answer)(?: back)?(?: about)?(?= )/, not: [...EN_TO_US, / questions?(?!\w)/] },
  ],
  whom: /(?:^ (?:to )?(?:it|them|him|her|this|that)(?![\w'])| (?:reviews?|reviewers?|comments?|feedback|customers?|ones?|newest|latest|last|first)(?![\w']))/,
  // "Answer quickly, which orders …": what comes before whom it is for may not be a question of its own.
  before: new RegExp(`[:,]| ${EN_ASKS} `),
};

const ES_TO_US = [/^ (?:a )?(?:m[ií](?![a-zñáéíóú])|esto|nos)(?![a-zñáéíóú])/, /pregunta/];
const SPANISH = {
  openings: ['por favor', 'ahora', 'y', 'ok', 'sí', 'si', 'hola', 'gracias', 'luego', 'me puedes', 'me podrías', 'me podrias', 'puedes', 'podrías', 'podrias', 'ayúdame a', 'ayudame a', 'ayúdanos a', 'ayudanos a',
    'me ayudas a', 'nos ayudas a', 'ayudas a', 'quiero', 'quisiera', 'necesito', 'hay que', 'vamos a'],
  make: [{
    verb: /^(?:(?:escr[ií]b|redact|prep[aá]r|sugi[eé]r|suger|publi[cq]|publ[ií]qu|pon|haz|hac|cre|dej|env[ií]|mand|piens|pens|propon)[a-zñáéíóú]{0,12}|dame|d[aá]nos|dar|una)(?= )/,
    reply: /(?:^| )(?:respuestas?|contestaci[oó]n(?:es)?)(?![a-zñáéíóú])/,
    between: /(?:^| )(?:sin|con|no) /,
    after: [/^ ?:/, /^ (?:a|sobre) (?:mi|esta|una) pregunta/, /^(?: a)? ?,? ?(?:qu[eé]|cu[aá])/],
  }],
  act: [
    { verb: /^(?:resp[oó]nde|cont[eé]sta)(?:rles|rle|les|le|r)?(?= |$)/, not: ES_TO_US },
    { verb: /^(?:qu[eé]|c[oó]mo) (?:les? )?(?:(?:debo|deber[ií]a|puedo|podr[ií]a) )?(?:les? )?(?:respond|contest)[a-zñáéíóú]{0,8}(?= |$)/, anyone: true, not: ES_TO_US },
    { verb: /^(?:qu[eé]|c[oó]mo) (?:les? (?:digo|dec[a-zñáéíóú]{1,6})|les? (?:debo|deber[ií]a|puedo|podr[ií]a) decir|(?:(?:debo|deber[ií]a|puedo|podr[ií]a) )?decirles?)(?= |$)/, anyone: true, not: ES_TO_US },
  ],
  whom: / (?:rese[nñ]as?|comentarios?|opini[oó]n(?:es)?|client[ea]s?|[uú]ltim[oa]s?|esa|ese|est[ea]|ell[oa]s?|[eé]l)(?![a-zñáéíóú])/,
  before: /[:,]| (?:qu[eé]|cu[aá]l|cu[aá]nt|qui[eé]n)/,
};

const ZH_REPLY = '(?:回复|回覆|回復|答复|答覆|回应|回應)';
// What "回复" may not be followed by: its rate or number, "me", "already done", a question of its own.
const ZH_TO_US = [/^(?:一下|下)?(?:率|数|數|时|時|的|我|你|了|过|過)/, /问题|問題|[：:]|哪|多少|几个|幾個|几点|幾點|谁|誰/];
const CHINESE = {
  joined: true,
  openings: ['请问', '請問', '请', '請', '麻烦', '麻煩', '帮忙', '幫忙', '帮我', '幫我', '帮', '幫', '给我', '給我', '替我', '我想要', '我想', '我要', '我需要', '需要', '你能不能', '能不能', '你可不可以', '可不可以',
    '你可以', '可以', '你能', '能', '好的', '好', '那', '现在', '現在', '再', '先', '你', '也', '就'],
  make: [{
    verb: /^(?:写|寫|起草|草拟|草擬|准备|準備|拟|擬|想|来|來|发|發|生成|做|弄|给出|給出|提供|建议|建議|改写|改寫)/,
    reply: new RegExp(ZH_REPLY), near: 18,
    between: /没|沒|未|不/,
    after: [/^(?:率|数|數|：|:|我)/, /^了(?:吗|嗎|没|沒)?$/],
  }],
  act: [
    { verb: new RegExp(`^(?:${ZH_REPLY}|回答)`), anyone: true, not: ZH_TO_US },
    // "对这条评论回复一下"
    { verb: /^(?:对|對|给|給|向|跟)/, then: new RegExp(`${ZH_REPLY}|回答`), near: 20, anyone: true, not: ZH_TO_US },
    { verb: /^回(?:一下|下)?(?=这|這|那|她|他|最新|最后|最後|客人|顾客|顧客|客户|客戶)/, anyone: true, not: [/问题|問題|[：:]/] },
    { verb: /^(?:该|該|应该|應該|要)?(?:怎么|怎麼|怎样|怎樣|如何)/, then: new RegExp(`${ZH_REPLY}|回答|回(?=她|他|这|這|那|客|顾|顧)`), near: 12, anyone: true, not: [/问题|問題/] },
    { verb: /^(?:该|該|应该|應該)/, then: new RegExp(`${ZH_REPLY}|回答|回(?=她|他|这|這|那|客|顾|顧)`), near: 8, anyone: true, not: [/问题|問題/] },
  ],
};

const RUSSIAN = {
  openings: ['пожалуйста', 'а', 'и', 'да', 'теперь', 'привет', 'спасибо', 'ну', 'потом', 'помоги мне', 'помогите мне', 'помоги', 'помогите', 'не мог бы', 'не могла бы', 'не могли бы', 'не можешь', 'не можете',
    'мог бы', 'могла бы', 'могли бы', 'можешь', 'можете', 'ты', 'вы', 'хочу', 'хотим', 'хотел бы', 'хотела бы', 'хотели бы', 'нужно', 'надо', 'давай', 'давайте', 'мне', 'нам'],
  make: [{
    verb: /^(?:(?:на)?(?:пиши|писать)|подготовь|подготовить|составь|составить|придумай|придумать|предложи|предложить|опубликуй|опубликовать|сделай|сделать|дай|дать|отправь|отправить|оставь|оставить|сочини|сочинить|нужен|нужны)(?:те)?(?=,? )/,
    reply: /(?:^| )ответы?(?![а-яё])/,
    between: /(?:^| )(?:без|нет|не) /,
    after: [/^ ?:/, /вопрос/, /^ на (?:то |это:)/, /^, ?(?:как|кто|что|ск)/],
  }],
  act: [
    { verb: /^(?:ответь|ответьте|ответить|отвечай|отвечайте)(?= |$)/, not: [/^ (?:мне|нам|на это:)(?![а-яё])/, /вопрос/] },
    { verb: /^(?:как|что) (?:(?:мне|нам) )?(?:(?:лучше|бы|можно|следует|стоит) )?(?:ответить|написать в ответ)(?= |$)/, anyone: true, not: [/вопрос/] },
  ],
  whom: / (?:отзыв[а-яё]{0,3}|комментари[а-яё]{0,3}|клиент[а-яё]{0,3}|покупател[а-яё]{0,3}|гост[а-яё]{0,3}|ему|ей|им|него|неё|нее|это|этот|последн[а-яё]{0,3}|нов[а-яё]{0,3})(?![а-яё])/,
  before: /[:,]| (?:как|кто|что|сколько)/,
};

const VI_TO_US = [/^ (?:cho )?(?:tôi|mình|câu hỏi)(?= |$|[,:])/, / câu hỏi/];
const VIETNAMESE = {
  openings: ['hãy', 'xin', 'ok', 'vâng', 'và', 'rồi', 'bây giờ', 'giờ', 'vui lòng', 'làm ơn', 'giúp tôi', 'giúp mình', 'giúp em', 'giúp chúng tôi', 'giúp', 'bạn có thể', 'bạn hãy', 'bạn', 'có thể',
    'tôi muốn', 'tôi cần', 'tôi', 'mình muốn', 'mình cần', 'mình', 'chúng tôi', 'cho tôi', 'cho mình', 'cho', 'cần', 'muốn'],
  make: [{
    verb: /^(?:viết|soạn|đăng|gửi|nghĩ ra|nghĩ|gợi ý|đề xuất|đưa ra|tạo|chuẩn bị|thảo|một)(?= )/,
    reply: /(?:^| )(?:trả lời|phản hồi|hồi đáp)(?= |$|[,:])/,
    between: /(?:^| )(?:chưa|không) /,
    after: [/^ ?:/, ...VI_TO_US],
  }],
  act: [
    { verb: /^(?:trả lời|phản hồi|hồi đáp)(?= |$)/, not: VI_TO_US },
    { verb: /^(?:(?:nên|phải|cần) )?(?:trả lời|phản hồi|nói gì với|nói với)(?= )/, then: /(?:thế nào|ra sao|như nào|gì|sao)(?= |$)/, anyone: true, not: VI_TO_US },
  ],
  whom: / (?:đánh giá|nhận xét|bình luận|khách|này|đó|nó|họ|mới nhất|cuối)(?= |$|,)/,
  before: /[:,]| (?:nào|bao nhiêu|ai) /,
};

const LANGUAGES = [ENGLISH, SPANISH, CHINESE, RUSSIAN, VIETNAMESE];
// A second half counts as well ("show the newest review and reply to it"), unless the sentence is a question about them.
const QUESTION = /^(?:(?:which|what|who|when|where|why|how|whether|is|are|do|does|did|has|have|was|were|any)(?!\w)|qu[eé]|cu[aá]|qui[eé]n|hay|哪|多少|几|幾|什么|什麼|谁|誰|有|как|какие|какой|сколько|кто|есть|bao nhiêu|những|cái nào|có )/;
const HALVES = /[,，、]| (?:and|then|y|и|а|và|rồi) |然后|然後|并且|並且|并|並/;

// ─── Reading them ──────────────────────────────────────────────────────────

const ENDED = /^[ ,]{0,3}$/;

/** "post … a reply": the reply is near the verb, and nothing between them or right after it says otherwise. */
function makesOne(rule, words) {
  const verb = rule.verb.exec(words);
  if (!verb) return false;
  const rest = words.slice(verb[0].length);
  const reply = rule.reply.exec(rest.slice(0, rule.near || NEAR));
  if (!reply) return false;
  const between = `${rest.slice(0, reply.index)} `;
  if (rule.between.test(between) || (rule.words && between.trim().split(' ').length > rule.words)) return false;
  const after = rest.slice(reply.index + reply[0].length);
  return !rule.after.some((no) => no.test(after));
}

/** "reply to Ann", "how do I answer this review": the act, and whom it is for where that has to be said. */
function doesIt(rule, words, { whom, before }) {
  const verb = rule.verb.exec(words);
  if (!verb) return false;
  let rest = words.slice(verb[0].length);
  if (rule.then) {
    const then = rule.then.exec(rest.slice(0, rule.near || MOST_LETTERS));
    if (!then) return false;
    if (rule.near) rest = rest.slice(then.index + then[0].length);
  }
  if (rule.not.some((no) => no.test(rest))) return false;
  if (rule.anyone || ENDED.test(rest)) return true;
  const found = whom.exec(rest.slice(0, NEAR));
  return Boolean(found) && !before.test(rest.slice(0, found.index));
}

/** The words without one polite opening at their start; the same words when there is none. */
function withoutOpening(words, { openings, joined }) {
  const found = openings.find((one) => words.startsWith(one) && (joined || ' ,!'.includes(words[one.length] || ' ')));
  if (!found) return words;
  let at = found.length;
  while (at < words.length && ' ,!，'.includes(words[at])) at += 1;
  return words.slice(at);
}

function partAsks(part) {
  return LANGUAGES.some((language) => {
    let words = part;
    for (let taken = 0; words && taken <= MOST_OPENINGS; taken += 1) {
      if (language.make.some((rule) => makesOne(rule, words)) || language.act.some((rule) => doesIt(rule, words, language))) return true;
      const shorter = withoutOpening(words, language);
      if (shorter === words) return false;
      words = shorter;
    }
    return false;
  });
}

/** Whether `message` asks for a reply to a customer. */
function asksFor(message) {
  const sentences = String(message || '').slice(0, 4000).split(/[.!?;\n。！？；]/).filter((one) => one.trim()).slice(0, MOST_SENTENCES);
  return sentences.some((sentence) => {
    const said = sentence.trim().slice(0, MOST_LETTERS).normalize('NFC').toLowerCase()
      .replace(/[’‘]/g, "'").replace(/[¿¡"“”]/g, '').replace(/\s+/g, ' ').trim();
    const halves = QUESTION.test(said) ? [] : said.split(HALVES, MOST_PARTS).slice(1).map((half) => half.trim());
    return [said, ...halves].some((part) => part && partAsks(part));
  });
}

module.exports = { asksFor };
