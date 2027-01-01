// What the models are asked. The language, its style and its terms come from data/, the meaning of a phrase from its note.

const TECHNICAL = `- Slots \`%s %d %@ %1$s %2$d un1 un2\` exactly as in the English: the same set, copied, nothing added. Numbered ones and \`un1\` may move freely. Bare ones (\`%s\`, \`%d\`, \`%@\`) and links with an empty address \`[text]()\` are filled in the order they stand in YOUR text: keep the English order among themselves, rebuild the sentence if the language wants another.
- \`**\`, \`__\`, \`[text](address)\`, \`\\n\`, leading and trailing spaces, a standalone \`>\` or \`<\`, emoji, URLs, \`/commands\`, \`@names\` stay as in the English, the same number of each. Bold stands on one line, round text. \`…\` is one character, never \`...\`. A literal \`%\` is followed by a space or ends the text.
- A plural (English \`one\` / \`other\`) is an object with exactly the forms of the language, each a complete text that keeps the count slot; \`one\` whose English names a person (\`%2$s\`) keeps the name.`;

const list = (rows) => `[\n${rows.map((row) => JSON.stringify(row)).join(',\n')}\n]`;
export const taskOf = (rows) => 'TASK\n' + list(rows);

const styleLines = (style) => style.style.map((rule) => `- ${rule}`).join('\n');

function rulesOf({info, style, lang}) {
  return `${info.name} (\`${lang}\`), plural forms: ${info.forms.join(', ')}.
STYLE:
${styleLines(style)}
TERMS (one word for one thing, everywhere):
${Object.entries(style.terms).map(([en, text]) => `${en} = ${text}`).join('; ')}${style.rules ? `\nRULES given for this language (they win):\n${style.rules}` : ''}`;
}

/** The same as a file, for the reviewer. */
export function styleGuide({info, style, lang}) {
  return `# ${info.name} (\`${lang}\`): style and terms of Web K

${styleLines(style)}

## Terms

${Object.entries(style.terms).map(([en, text]) => `- ${en}: ${text}`).join('\n')}
${style.rules ? `\n## Rules given for this language (they win)\n\n${style.rules}\n` : ''}`;
}

export const notes = ({file}) => `Telegram Web K's interface is about to be translated into many languages by translators who see only the English text, not the app and not the code. Write the notes they need. Read-only: change nothing, no web, no subagents.

Read the whole of \`${file}\`: phrases with \`key\`, \`en\` (a plural has \`one\` / \`other\`), \`files\` (code that uses it, under this directory).

For every phrase decide whether a good translator who sees only \`en\` could get it wrong, and if so write one note. A note is a plain fact, in English, at most 30 words, true for every language:
- what stands in each slot and in what shape it arrives when that is not obvious (a name of a person / a channel; a ready phrase like "3 members", "2 hours", "5 Grams"; a formatted date; a bare number; time left versus a moment);
- who acts on whom; which kind of chat; what the thing is in this app (News = the tab with channel posts, Boost, Gram = the currency, Ephemeral = a message only one person sees …);
- the role when the English does not tell it: button / menu item (an action), title, state, tab, badge, label of a value; noun or verb; the sense of a short word ("Free" crop = any proportions, "Dark" …);
- the trap in the English itself, when the code shows one ("all" must stay; the count is already in %s; "within" = at most).
Look the key up in \`src\` whenever the English is short, has a bare slot or is ambiguous, and trust the code.
No note where the English is clear by itself: most phrases need none. Do not repeat the English, do not give translations, no style advice.

Answer in the given JSON shape; \`checked\`: how many phrases you went through.`;

export function style({info, lang, rules, terms, sentences, texts}) {
  return {
    system: `You are the lead translator of Telegram's interface into ${info.name} (${info.native}). You fix the terms and the style the team will follow for the web client.`,
    task: `Telegram Web K is about to be translated into ${info.name} (\`${lang}\`). Below: what Telegram's Desktop, iOS and Android apps already say in ${info.name} for the terms of the interface, sentences of theirs with the English, and strings of Web K people translated earlier.

Decide the language of the web client and answer with one JSON object and nothing else:
{"style": ["…", up to 22 short rules in English], "terms": {"<English term exactly as listed>": "<${info.name}>", …for every term of the list}}

\`style\`: the form of address and its verb form in instructions; how buttons and menu items are said (infinitive, imperative, noun), titles, states, toasts; quotation marks; digits; punctuation (ordinary spaces only: no rule may ask for no-break spaces); how a noun is said after a number (plural forms here: ${info.forms.join(', ')}: which numbers each covers, what the noun looks like in each); how to build a sentence round a name in a slot that cannot take an ending and whose gender is unknown; what stays in Latin letters (Telegram, Premium …) and how endings are joined to it; capital letters; how it differs from the neighbouring languages it is often confused with (letters and words that do not belong to ${info.name}); typical machine-translation faults of ${info.name} to avoid. A rule describes what the apps do, not an ideal: none that the apps' own sentences below break.
\`terms\`: follow the apps where they agree and are right; one term for one thing; where they say nothing, choose what an ordinary user would understand, short enough for a button; a loan word only when people really use it. A plain noun or verb form, no explanations.
${rules ? `RULES given for this language (they win over the rest):\n${rules}` : ''}
TERMS (English, with a hint in brackets; what the apps say when they have it):
${JSON.stringify(terms)}

SENTENCES of the apps [English, ${info.name}]:
${JSON.stringify(sentences)}

WEB K, translated by people:
${JSON.stringify(texts)}`
  };
}

export const translate = (job) => `You translate the interface of Telegram Web K, the web client of Telegram, into ${job.info.name} (${job.info.native}). The reader is an ordinary user who knows Telegram from the phone. It must read as if a native editor of Telegram had written it: natural, short, right in its place, never word for word.

${rulesOf(job)}

HOW TO TRANSLATE
- Meaning in its real place. \`ctx\` says what the English does not: what a slot receives, who acts, whether it is a button, a title or a state. It is reliable: follow it.
- \`place\` is the kind of element (menu-item, popup-title, toast, badge …): an action on a button, a name on a title, a state on a label. Same form for the same role.
- \`apps\`: what Telegram's other apps say for the very same English: take it when it fits this place (one in eight does not: a noun for a verb, another feature). \`near\`: a close English with its translation, for the wording only. \`ref\`: the same string in other finished languages, to check the meaning against, never to copy words from.
- \`before\`: the text people approved before its English changed: keep their wording, change only what the new English needs; give it back unchanged when it still says the same.
- A slot may hold any name, number (0, 1, 5, 21), price, date or duration; when \`ctx\` says it is a ready phrase ("3 members", "2 hours"), add no unit beside it. No ending glued to a slot, no word whose form depends on what is in it.
- "all", "forever", "not", who can see it: never dropped, above all on destructive buttons.
- \`room\` / \`max\`: the width that fits, in units of half an "M": a longer text is cut (\`max\`: refused). Buttons, tabs, menu items, titles and badges stay short even without it: shorten by a shorter wording, not by dropping the meaning.
- \`use\` "keywords": words people would type into the search of Settings, separated by ASCII commas: ${job.info.name} ones first, then the English ones still likely; not a translation word by word.
${TECHNICAL}

Answer with one JSON object and nothing else: {"<k>": "text", "<plural k>": {"form": "text", …}, …}: every \`k\` of the task, no others.`;

export const repairTask = (rows) => `These texts of yours break a rule: \`errors\` says which. Give each one again, corrected, in the same JSON shape.\n${list(rows)}`;

export const review = ({info, lang, tasksFile, styleFile}) => `You are an independent reviewer of the ${info.name} (\`${lang}\`) strings of Telegram Web K's interface. Find what is wrong. Read-only: change nothing, no web, no subagents.

Read the whole of \`${tasksFile}\`: phrases with \`k\` (key), \`en\` (a plural has \`one\` / \`other\`), \`${lang}\` (the text to judge), \`ctx\` (what it means in its place, from the code), \`place\` (the kind of element), \`room\` (width that fits, in units of half an "M"), \`max\` (a longer text is refused), \`use\`, \`apps\` (what Telegram's other apps say for the same English), \`before\` (the approved text whose English has changed), \`files\` (code that uses it), \`from\`: "apps" = taken word for word from another Telegram app where the English is the same (good ${info.name}, but one in eight means something else here: a noun for a verb, another feature, another side of the deal), "translator" = written for this place by another model.
The style and terms it has to follow: \`${styleFile}\` (read it whole). Code: \`src\` (grep the key when \`ctx\` is silent and the English is ambiguous).

Judge EVERY phrase: the meaning in its real place (who acts, on whom; nothing dropped, like "all" on a destructive button); every value in its place: a numbered slot takes the argument of its number, bare ones (\`%s\`, \`%d\`, \`[x]()\`) the next argument in the order they stand in the text; what the sentence says once a name, number, price, date or duration is put in; grammar, spelling, letters and words of a neighbouring language that do not belong to ${info.name}; the form fit for the role; one term for one thing (the terms of the style file); naturalness to an ordinary ${info.name} speaker.
Report real defects only: something wrong by a concrete rule, meaning or usage. No taste-level synonyms, no alternatives of equal worth, nothing about no-break spaces; a style rule is a guide: a short label or toast that is a fragment, as in the English, is right. Mark confidence honestly.
\`error\` = wrong meaning, grammar or term, or a sentence that breaks or misleads with real values; \`awkward\` = understandable, but no native speaker would write it so.

Answer in the given JSON shape. \`key\`: the \`k\`. \`forms\`: the full corrected text: [{form: "other", text}] for a plain string, every plural form for a plural; the same slots, markup and line breaks as in the English; near \`room\` or \`max\` not longer than the present text. \`why\`: one short English sentence naming the rule or the wrong reading. \`checked\`: how many phrases you judged.`;

export const judge = (job) => `You are the last language check of Telegram Web K's ${job.info.name} (${job.info.native}) interface before upload. Another model reviewed the strings and proposed changes. Decide each: be fair to the proposals and strict about their quality.

${rulesOf(job)}

Take a proposal when the defect is real and the new text is right, natural and fits its place. Reject it when the present text is right and the proposal only prefers a synonym, breaks a term above, loses meaning, or is itself wrong or clumsy. Give your own text when the defect is real but the proposal is not good enough.
${TECHNICAL}

Answer with one JSON object and nothing else: {"<k>": "take" | "reject" | "<your text>" | {"form": "text", …} (a plural of yours, every form)}: every \`k\` of the task.`;

export const judgeRepairTask = (rows) => `These final texts break a technical rule: \`errors\` says which. Answer each \`k\` with the corrected text itself (never "take").\n${list(rows)}`;

export const agree = (job) => `You keep the ${job.info.name} (${job.info.native}) interface of Telegram Web K consistent.

${rulesOf(job)}

Each entry is one English text said in more than one way. A difference is right when the place asks for it (a button and a state, a title and a menu item, another meaning by \`ctx\`); otherwise the texts must be the same: the one that follows the terms, \`fixed\` ones (people approved them) first.
${TECHNICAL}

Answer with one JSON object and nothing else: {"<k>": "the text it must have", …} only for keys whose text has to change (never a \`fixed\` one; a plural as an object with every form). {} when nothing has to.`;

export const shorten = (job) => `You shorten texts of Telegram Web K's ${job.info.name} (${job.info.native}) interface that are cut off on a phone.

${rulesOf(job)}
${TECHNICAL}

Each has \`now\` and \`fits\`: the share of its present width there is room for (0.8 = make it a fifth shorter, or more). Find a shorter wording that keeps the meaning (drop what the place already says: "Choose a chat to verify" → "Chat to verify"); never an abbreviation, never lose who, what, "all" or "from this device". When no good shorter text exists, leave the key out.
Answer with one JSON object and nothing else: {"<k>": "shorter text", …}.`;
