export const SPELLING_LEVELS = ['Beginner', 'Intermediate', 'Advanced', 'Expert'] as const;
export type SpellingLevel = (typeof SPELLING_LEVELS)[number];

export const SPELLING_CERT_TYPES = [
  'Beginner',
  'Intermediate',
  'Advanced',
  'Expert',
  'Champion',
  'Outstanding',
] as const;

export const SPELLING_WORD_BANK: Record<SpellingLevel, Record<string, string[]>> = {
  Beginner: {
    Everyday: 'apple,water,house,mother,father,friend,happy,table,chair,market,bread,sleep,green,small,dance'.split(','),
    School: 'book,pencil,teacher,school,class,write,read,lesson,paper,bag,desk,pupil,answer,number,letter'.split(','),
    Nature: 'tree,river,rain,sun,moon,star,flower,bird,fish,grass,cloud,wind'.split(','),
  },
  Intermediate: {
    Everyday: 'beautiful,brother,breakfast,calendar,favourite,library,neighbour,receive,separate,vegetable,yesterday,interesting,different,business,surprise'.split(','),
    School: 'homework,language,mathematics,examination,science,history,geography,computer,dictionary,vocabulary,sentence,question,exercise,chemistry,classroom'.split(','),
    Nature: 'mountain,volcano,thunder,rainbow,forest,desert,island,climate,weather,waterfall,harvest,seasons'.split(','),
  },
  Advanced: {
    Academic: 'accommodation,achievement,acknowledge,environment,government,independent,knowledge,necessary,occasion,opportunity,parliament,privilege,pronunciation,recommend,responsibility,restaurant,schedule,successful,temperature,unfortunately'.split(','),
    Science: 'atmosphere,electricity,experiment,gravity,hypothesis,laboratory,molecule,photosynthesis,microscope,thermometer,evaporation,bacteria,ecosystem,biology,digestion,magnetism,radiation,pollution,nutrition,vibration'.split(','),
  },
  Expert: {
    Challenging: 'conscientious,entrepreneur,embarrassment,idiosyncrasy,maintenance,miscellaneous,onomatopoeia,perseverance,questionnaire,rhythm,surveillance,unnecessary,withhold,bureaucracy,camaraderie,connoisseur,conscience,pneumonia,pseudonym,sacrilegious'.split(','),
    Academic: 'accessible,acquaintance,beneficiary,committee,correspondence,definitely,discipline,exaggerate,fluorescent,guarantee,harassment,humorous,hypocrisy,jewellery,judgement,liaison,millennium,occurrence,psychology,threshold'.split(','),
  },
};

export const SPELLING_CATEGORIES = Array.from(
  new Set(Object.values(SPELLING_WORD_BANK).flatMap((o) => Object.keys(o))),
);

export const SPELLING_TIME_LIMITS = {
  typed: { Beginner: 30, Intermediate: 25, Advanced: 20, Expert: 15 },
  voice: { Beginner: 45, Intermediate: 40, Advanced: 35, Expert: 30 },
} as const;

export const SPELLING_RULES: Array<{ title: string; detail: string; examples: string[] }> = [
  {
    title: 'i before e',
    detail: 'Write “i” before “e” except after “c”: believe, receive. Exceptions include neighbour and weird.',
    examples: ['believe', 'receive', 'neighbour', 'weird'],
  },
  {
    title: 'Silent letters',
    detail: 'Some letters are not pronounced in speech: knowledge (k), psychology (p), rhythm (h), pneumonia (p).',
    examples: ['knowledge', 'psychology', 'rhythm', 'pneumonia'],
  },
  {
    title: 'Double consonants',
    detail: 'Double the last consonant when adding -ing or -ed to short words: run -> running, plan -> planned.',
    examples: ['running', 'planned', 'stopped', 'committed'],
  },
  {
    title: 'Drop the silent e',
    detail: 'Drop the final silent e before adding -ing: write -> writing, make -> making.',
    examples: ['writing', 'making', 'coming', 'hoping'],
  },
  {
    title: 'Plurals',
    detail: 'Add -es to words ending in s, x, z, ch, sh: box -> boxes. Change y to ies after a consonant: city -> cities.',
    examples: ['boxes', 'cities', 'libraries', 'countries'],
  },
  {
    title: '-ful has one l',
    detail: 'Write suffix -ful with one l: beautiful, careful, helpful, successful.',
    examples: ['beautiful', 'careful', 'helpful', 'successful'],
  },
  {
    title: 'British spelling',
    detail: 'Nigerian schools follow British English conventions: colour, favourite, neighbour, jewellery, judgement.',
    examples: ['colour', 'favourite', 'neighbour', 'jewellery'],
  },
  {
    title: 'Prefixes keep their letters',
    detail: 'Keep all root letters after prefixes: un- + necessary = unnecessary; mis- + spell = misspell.',
    examples: ['unnecessary', 'misspell', 'disappear', 'dissatisfied'],
  },
  {
    title: 'Say it in parts',
    detail: 'Break long words into clear syllables before spelling: en-vi-ron-ment, op-por-tu-ni-ty.',
    examples: ['environment', 'opportunity', 'accommodation', 'responsibility'],
  },
];

export const DEFAULT_SPELLING_CONFIG = {
  thr: { Beginner: 70, Intermediate: 75, Advanced: 80, Expert: 85, Champion: 95, Outstanding: 100 },
  tpl: 'classic' as const,
  color: '',
  signer: '',
  signTitle: 'Director of Studies',
  minQ: 10,
  approval: true,
  title: {
    Champion: 'Spelling Champion Certificate',
    Outstanding: 'Outstanding Performance Certificate',
  },
  desc: {
    lvl: 'has successfully completed the {level} spelling level with a score of {pct}%.',
    Champion: 'has shown exceptional mastery of English spelling at the Expert level with a score of {pct}%.',
    Outstanding: 'is awarded this certificate for an outstanding performance with a score of {pct}%.',
  },
};

const LETTER_MAP: Record<string, string> = {};
[
  ['a', 'ay', 'eh'],
  ['b', 'be', 'bee'],
  ['c', 'see', 'sea', 'cee'],
  ['d', 'dee'],
  ['e', 'ee'],
  ['f', 'ef', 'eff'],
  ['g', 'gee', 'jee'],
  ['h', 'aitch'],
  ['i', 'eye', 'aye'],
  ['j', 'jay'],
  ['k', 'kay'],
  ['l', 'el', 'ell'],
  ['m', 'em'],
  ['n', 'en'],
  ['o', 'oh', 'owe'],
  ['p', 'pea', 'pee'],
  ['q', 'queue', 'cue'],
  ['r', 'are', 'ar'],
  ['s', 'es', 'ess'],
  ['t', 'tea', 'tee'],
  ['u', 'you', 'ewe'],
  ['v', 'vee'],
  ['w'],
  ['x', 'ex'],
  ['y', 'why', 'wye'],
  ['z', 'zed', 'zee'],
].forEach((group) => {
  group.forEach((alias) => {
    LETTER_MAP[alias] = group[0];
  });
});

export function parseSpokenLetters(raw: string): string | null {
  const tokens = String(raw)
    .toLowerCase()
    .replace(/[^a-z\s\-.]/g, ' ')
    .split(/[\s\-.]+/)
    .filter(Boolean);
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    if (tk === 'double' && tokens[i + 1]) {
      const next = tokens[i + 1];
      if (next === 'u' || next === 'you') {
        out += 'w';
        i++;
        continue;
      }
      const letter = LETTER_MAP[next] || (next.length === 1 ? next : '');
      if (letter) {
        out += letter + letter;
        i++;
        continue;
      }
    }
    if (tk.length === 1) {
      out += tk;
    } else if (LETTER_MAP[tk]) {
      out += LETTER_MAP[tk];
    } else {
      return null;
    }
  }
  return out;
}

export function levenshteinDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

export function bestSpokenLetterMatch(alternatives: string[], targetWord: string): string {
  const candidates = alternatives.map(parseSpokenLetters).filter((v): v is string => Boolean(v));
  if (!candidates.length) return '';
  return candidates.sort((x, y) => levenshteinDistance(x, targetWord) - levenshteinDistance(y, targetWord))[0];
}
