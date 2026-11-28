'use strict';

/**
 * KinMap kinship dictionary (Tamil / Tanglish).
 *
 * This module is deliberately pure data + a small accessor so it can be used
 * by the relationship engine, the public dictionary API and the seed script
 * without any database dependency. Terms follow the shared contract's key
 * list; `alternatives` covers common regional variants.
 */

const terms = {
  father: {
    english: 'Father', tamil: 'அப்பா', tanglish: 'Appa', alternatives: ['Dad', 'Appa', 'Thanthai'],
    region: 'Tamil', genderRequirement: 'male',
  },
  mother: {
    english: 'Mother', tamil: 'அம்மா', tanglish: 'Amma', alternatives: ['Mom', 'Amma', 'Annai'],
    region: 'Tamil', genderRequirement: 'female',
  },
  son: {
    english: 'Son', tamil: 'மகன்', tanglish: 'Magan', alternatives: ['Magan', 'Boy'],
    region: 'Tamil', genderRequirement: 'male',
  },
  daughter: {
    english: 'Daughter', tamil: 'மகள்', tanglish: 'Magal', alternatives: ['Magal', 'Girl'],
    region: 'Tamil', genderRequirement: 'female',
  },
  paternalGrandfather: {
    english: "Father's Father (Paternal Grandfather)", tamil: 'தாத்தா', tanglish: 'Thatha',
    alternatives: ['Thatha', 'Grandfather', 'Paternal Grandfather'], region: 'Tamil', genderRequirement: 'male',
  },
  paternalGrandmother: {
    english: "Father's Mother (Paternal Grandmother)", tamil: 'பாட்டி', tanglish: 'Paati',
    alternatives: ['Paati', 'Grandmother', 'Paternal Grandmother'], region: 'Tamil', genderRequirement: 'female',
  },
  maternalGrandfather: {
    english: "Mother's Father (Maternal Grandfather)", tamil: 'தாத்தா', tanglish: 'Thatha',
    alternatives: ['Thatha', 'Maternal Grandfather', 'Mother-side Thatha'], region: 'Tamil', genderRequirement: 'male',
  },
  maternalGrandmother: {
    english: "Mother's Mother (Maternal Grandmother)", tamil: 'பாட்டி', tanglish: 'Paati',
    alternatives: ['Paati', 'Maternal Grandmother', 'Mother-side Paati'], region: 'Tamil', genderRequirement: 'female',
  },
  fathersElderBrother: {
    english: "Father's Elder Brother", tamil: 'பெரியப்பா', tanglish: 'Periyappa',
    alternatives: ['Periyappa', 'Big Father', 'Elder Paternal Uncle'], region: 'Tamil',
    genderRequirement: 'male', ageRequirement: 'elder',
  },
  fathersElderBrothersWife: {
    english: "Father's Elder Brother's Wife", tamil: 'பெரியம்மா', tanglish: 'Periyamma',
    alternatives: ['Periyamma', 'Big Mother', 'Elder Paternal Aunt'], region: 'Tamil', genderRequirement: 'female',
  },
  fathersYoungerBrother: {
    english: "Father's Younger Brother", tamil: 'சித்தப்பா', tanglish: 'Chithappa',
    alternatives: ['Chithappa', 'Little Father', 'Younger Paternal Uncle'], region: 'Tamil',
    genderRequirement: 'male', ageRequirement: 'younger',
  },
  fathersYoungerBrothersWife: {
    english: "Father's Younger Brother's Wife", tamil: 'சித்தி', tanglish: 'Chithi',
    alternatives: ['Chithi', 'Younger Paternal Aunt'], region: 'Tamil', genderRequirement: 'female',
  },
  fathersSister: {
    english: "Father's Sister", tamil: 'அத்தை', tanglish: 'Athai',
    alternatives: ['Athai', 'Paternal Aunt'], region: 'Tamil', genderRequirement: 'female',
  },
  fathersSistersHusband: {
    english: "Father's Sister's Husband", tamil: 'அத்தான் / மாமா', tanglish: 'Athaan / Mama',
    alternatives: ['Athaan', 'Mama', 'Paternal Aunt’s Husband'], region: 'Tamil', genderRequirement: 'male',
  },
  mothersBrother: {
    english: "Mother's Brother", tamil: 'மாமா', tanglish: 'Mama',
    alternatives: ['Mama', 'Maternal Uncle'], region: 'Tamil', genderRequirement: 'male',
  },
  mothersBrothersWife: {
    english: "Mother's Brother's Wife", tamil: 'மாமி', tanglish: 'Mami',
    alternatives: ['Mami', 'Maternal Aunt'], region: 'Tamil', genderRequirement: 'female',
  },
  mothersSister: {
    english: "Mother's Sister", tamil: 'சித்தி / பெரியம்மா', tanglish: 'Chithi / Periyamma',
    alternatives: ['Chithi', 'Periyamma', 'Maternal Aunt'], region: 'Tamil', genderRequirement: 'female',
  },
  mothersElderSister: {
    english: "Mother's Elder Sister", tamil: 'பெரியம்மா', tanglish: 'Periyamma',
    alternatives: ['Periyamma', 'Elder Maternal Aunt', 'Chithi'], region: 'Tamil', genderRequirement: 'female', ageRequirement: 'elder',
  },
  mothersYoungerSister: {
    english: "Mother's Younger Sister", tamil: 'சித்தி', tanglish: 'Chithi',
    alternatives: ['Chithi', 'Younger Maternal Aunt', 'Periyamma'], region: 'Tamil', genderRequirement: 'female', ageRequirement: 'younger',
  },
  brothersSon: {
    english: "Brother's Son", tamil: 'அண்ணனின் மகன்', tanglish: 'Annannin Magan',
    alternatives: ['Annannin Magan', 'Brother’s Son', 'Marumagan'], region: 'Tamil', genderRequirement: 'male',
  },
  brothersDaughter: {
    english: "Brother's Daughter", tamil: 'அண்ணனின் மகள்', tanglish: 'Annannin Magal',
    alternatives: ['Annannin Magal', 'Brother’s Daughter', 'Marumagal'], region: 'Tamil', genderRequirement: 'female',
  },
  sistersSon: {
    english: "Sister's Son", tamil: 'சகோதரியின் மகன்', tanglish: 'Sakothariyin Magan',
    alternatives: ['Sakothariyin Magan', 'Sister’s Son', 'Marumagan'], region: 'Tamil', genderRequirement: 'male',
  },
  sistersDaughter: {
    english: "Sister's Daughter", tamil: 'சகோதரியின் மகள்', tanglish: 'Sakothariyin Magal',
    alternatives: ['Sakothariyin Magal', 'Sister’s Daughter', 'Marumagal'], region: 'Tamil', genderRequirement: 'female',
  },
  fathersBrothersSon: {
    english: "Father's Brother's Son", tamil: 'பெரியப்பா / சித்தப்பா மகன்', tanglish: 'Periyappa / Chithappa Magan',
    alternatives: ['Periyappa Magan', 'Chithappa Magan', 'Paternal Uncle’s Son', 'First Cousin'], region: 'Tamil', genderRequirement: 'male',
  },
  fathersBrothersDaughter: {
    english: "Father's Brother's Daughter", tamil: 'பெரியப்பா / சித்தப்பா மகள்', tanglish: 'Periyappa / Chithappa Magal',
    alternatives: ['Periyappa Magal', 'Chithappa Magal', 'Paternal Uncle’s Daughter', 'First Cousin'], region: 'Tamil', genderRequirement: 'female',
  },
  fathersSistersSon: {
    english: "Father's Sister's Son", tamil: 'அத்தை மகன்', tanglish: 'Athai Magan',
    alternatives: ['Athai Magan', 'Paternal Aunt’s Son', 'First Cousin'], region: 'Tamil', genderRequirement: 'male',
  },
  fathersSistersDaughter: {
    english: "Father's Sister's Daughter", tamil: 'அத்தை மகள்', tanglish: 'Athai Magal',
    alternatives: ['Athai Magal', 'Paternal Aunt’s Daughter', 'First Cousin'], region: 'Tamil', genderRequirement: 'female',
  },
  mothersBrothersSon: {
    english: "Mother's Brother's Son", tamil: 'மாமா மகன்', tanglish: 'Mama Magan',
    alternatives: ['Mama Magan', 'Maternal Uncle’s Son', 'First Cousin'], region: 'Tamil', genderRequirement: 'male',
  },
  mothersBrothersDaughter: {
    english: "Mother's Brother's Daughter", tamil: 'மாமா மகள்', tanglish: 'Mama Magal',
    alternatives: ['Mama Magal', 'Maternal Uncle’s Daughter', 'First Cousin'], region: 'Tamil', genderRequirement: 'female',
  },
  mothersSistersSon: {
    english: "Mother's Sister's Son", tamil: 'சித்தி / பெரியம்மா மகன்', tanglish: 'Chithi / Periyamma Magan',
    alternatives: ['Chithi Magan', 'Periyamma Magan', 'Maternal Aunt’s Son', 'First Cousin'], region: 'Tamil', genderRequirement: 'male',
  },
  mothersSistersDaughter: {
    english: "Mother's Sister's Daughter", tamil: 'சித்தி / பெரியம்மா மகள்', tanglish: 'Chithi / Periyamma Magal',
    alternatives: ['Chithi Magal', 'Periyamma Magal', 'Maternal Aunt’s Daughter', 'First Cousin'], region: 'Tamil', genderRequirement: 'female',
  },
  mothersSistersHusband: {
    english: "Mother's Sister's Husband", tamil: 'மாமா', tanglish: 'Mama',
    alternatives: ['Mama', 'Maternal Aunt’s Husband'], region: 'Tamil', genderRequirement: 'male',
  },
  elderBrother: {
    english: 'Elder Brother', tamil: 'அண்ணன்', tanglish: 'annan',
    alternatives: ['Annan', 'Big Brother'], region: 'Tamil', genderRequirement: 'male', ageRequirement: 'elder',
  },
  youngerBrother: {
    english: 'Younger Brother', tamil: 'தம்பி', tanglish: 'thambi',
    alternatives: ['Thambi', 'Little Brother'], region: 'Tamil', genderRequirement: 'male', ageRequirement: 'younger',
  },
  elderSister: {
    english: 'Elder Sister', tamil: 'அக்கா', tanglish: 'akka',
    alternatives: ['Akka', 'Big Sister'], region: 'Tamil', genderRequirement: 'female', ageRequirement: 'elder',
  },
  youngerSister: {
    english: 'Younger Sister', tamil: 'தங்கை', tanglish: 'thangai',
    alternatives: ['Thangai', 'Little Sister'], region: 'Tamil', genderRequirement: 'female', ageRequirement: 'younger',
  },
  youngerSisterColloquial: {
    english: 'Younger Sister (colloquial)', tamil: 'தங்கச்சி', tanglish: 'thangachi',
    alternatives: ['Thangachi', 'Thangai'], region: 'Tamil (colloquial)', genderRequirement: 'female',
    ageRequirement: 'younger',
  },
  wife: {
    english: 'Wife', tamil: 'மனைவி', tanglish: 'Manaivi', alternatives: ['Manaivi', 'Spouse'],
    region: 'Tamil', genderRequirement: 'female',
  },
  husband: {
    english: 'Husband', tamil: 'கணவர்', tanglish: 'Kanavar', alternatives: ['Kanavar', 'Spouse'],
    region: 'Tamil', genderRequirement: 'male',
  },
  elderBrothersWife: {
    english: "Elder Brother's Wife", tamil: 'அண்ணி', tanglish: 'Anni',
    alternatives: ['Anni', 'Elder Sister-in-law'], region: 'Tamil', genderRequirement: 'female',
  },
  youngerBrothersWife: {
    english: "Younger Brother's Wife", tamil: 'தம்பி மனைவி', tanglish: 'Thambi Manaivi',
    alternatives: ['Thambi Manaivi', 'Younger Sister-in-law'], region: 'Tamil', genderRequirement: 'female',
  },
  wifesBrother: {
    english: "Wife's Brother", tamil: 'மச்சான்', tanglish: 'Machan',
    alternatives: ['Machan', 'Brother-in-law'], region: 'Tamil', genderRequirement: 'male',
  },
  wifesSister: {
    english: "Wife's Sister", tamil: 'மைத்துனி', tanglish: 'Maithuni',
    alternatives: ['Maithuni', 'Sister-in-law'], region: 'Tamil', genderRequirement: 'female',
  },
  husbandsBrother: {
    english: "Husband's Brother", tamil: 'கொழுந்தன் / மாமா', tanglish: 'Kozhundhan / Maithunar',
    alternatives: ['Kozhundhan', 'Maithunar', 'Mama', 'Brother-in-law'], region: 'Tamil', genderRequirement: 'male',
  },
  husbandsSister: {
    english: "Husband's Sister", tamil: 'நாத்தனார்', tanglish: 'Naathanar',
    alternatives: ['Naathanar', 'Sister-in-law'], region: 'Tamil', genderRequirement: 'female',
  },
  fatherInLaw: {
    english: 'Father-in-law', tamil: 'மாமனார்', tanglish: 'Mamanar',
    alternatives: ['Mamanar', 'Wife’s Father'], region: 'Tamil', genderRequirement: 'male',
  },
  motherInLaw: {
    english: 'Mother-in-law', tamil: 'மாமியார்', tanglish: 'Mamiyar',
    alternatives: ['Mamiyar', 'Wife’s Mother'], region: 'Tamil', genderRequirement: 'female',
  },
  firstCousin: {
    english: 'First Cousin', tamil: 'முதல் உறவினர்', tanglish: 'First Cousin',
    alternatives: ['First Cousin', 'Muthal Uravinar', 'Cousin'], region: 'Tamil',
  },
  secondCousin: {
    english: 'Second Cousin', tamil: 'இரண்டாம் உறவினர்', tanglish: 'Second Cousin',
    alternatives: ['Second Cousin', 'Irandaam Uravinar'], region: 'Tamil',
  },
  nephew: {
    english: 'Nephew', tamil: 'மருமகன்', tanglish: 'Marumagan',
    alternatives: ['Marumagan', 'Sibling’s Son'], region: 'Tamil', genderRequirement: 'male',
  },
  niece: {
    english: 'Niece', tamil: 'மருமகள்', tanglish: 'Marumagal',
    alternatives: ['Marumagal', 'Sibling’s Daughter'], region: 'Tamil', genderRequirement: 'female',
  },
  grandfather: {
    english: 'Grandfather', tamil: 'தாத்தா', tanglish: 'Thatha',
    alternatives: ['Thatha', 'Grandpa'], region: 'Tamil', genderRequirement: 'male',
  },
  grandmother: {
    english: 'Grandmother', tamil: 'பாட்டி', tanglish: 'Paati',
    alternatives: ['Paati', 'Grandma'], region: 'Tamil', genderRequirement: 'female',
  },
  greatGrandfather: {
    english: 'Great Grandfather', tamil: 'கொள்ளு தாத்தா', tanglish: 'Kolla Thatha',
    alternatives: ['Kolla Thatha', 'Great-grandfather'], region: 'Tamil', genderRequirement: 'male',
  },
  greatGrandmother: {
    english: 'Great Grandmother', tamil: 'கொள்ளு பாட்டி', tanglish: 'Kolla Paati',
    alternatives: ['Kolla Paati', 'Great-grandmother'], region: 'Tamil', genderRequirement: 'female',
  },
  unknown: {
    english: 'Unknown', tamil: 'தெரியவில்லை', tanglish: 'Unknown',
    alternatives: ['Unknown', 'Terriyavillai', 'Not known'],
  },

  // --- Extra convenience keys used by the engine for compound phrases -------
  sibling: {
    english: 'Sibling', tamil: 'உறவினர்', tanglish: 'Uravinar', alternatives: ['Sibling', 'Uravinar'],
  },
  spouse: {
    english: 'Spouse', tamil: 'மனைவி / கணவர்', tanglish: 'Manaivi / Kanavar',
    alternatives: ['Spouse', 'Partner'],
  },
  parent: {
    english: 'Parent', tamil: 'பெற்றோர்', tanglish: 'Petrror', alternatives: ['Parent'],
  },
  child: {
    english: 'Child', tamil: 'குழந்தை', tanglish: 'Kuzhandhai', alternatives: ['Child'],
  },
  cousin: {
    english: 'Cousin', tamil: 'உறவினர்', tanglish: 'Uravinar', alternatives: ['Cousin'],
  },
  grandson: {
    english: 'Grandson', tamil: 'பேரன்', tanglish: 'Peran', alternatives: ['Grandson', 'Peran'],
    genderRequirement: 'male',
  },
  granddaughter: {
    english: 'Granddaughter', tamil: 'பேத்தி', tanglish: 'Pethi', alternatives: ['Granddaughter', 'Pethi'],
    genderRequirement: 'female',
  },
  daughterInLaw: {
    english: "Son's Wife (Daughter-in-law)", tamil: 'மருமகள்', tanglish: 'Marumagal',
    alternatives: ['Daughter-in-law', 'Marumagal'],
  },
  sonInLaw: {
    english: "Daughter's Husband (Son-in-law)", tamil: 'மருமகன்', tanglish: 'Marumagan',
    alternatives: ['Son-in-law', 'Marumagan'],
  },
};

/** Return an immutable copy with merged alternatives. */
function term(key, overrides = {}) {
  const base = terms[key] || {
    english: key, tamil: '', tanglish: key, alternatives: [],
  };
  const mergedAlternatives = [...new Set([...(base.alternatives || []), ...(overrides.alternatives || [])])];
  return {
    english: overrides.english ?? base.english,
    tamil: overrides.tamil ?? base.tamil,
    tanglish: overrides.tanglish ?? base.tanglish,
    alternatives: mergedAlternatives,
    ...(base.region || overrides.region ? { region: overrides.region ?? base.region } : {}),
    ...(base.genderRequirement || overrides.genderRequirement
      ? { genderRequirement: overrides.genderRequirement ?? base.genderRequirement }
      : {}),
    ...(base.ageRequirement || overrides.ageRequirement
      ? { ageRequirement: overrides.ageRequirement ?? base.ageRequirement }
      : {}),
  };
}

const KEYS = Object.keys(terms);

module.exports = {
  ...terms,
  term,
  dictionary: terms,
  allTerms: terms,
  KEYS,
  has: (key) => Object.prototype.hasOwnProperty.call(terms, key),
};
