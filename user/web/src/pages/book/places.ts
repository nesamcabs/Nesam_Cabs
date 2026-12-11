// The places the booking page's phone hero shows, one after another (HeroStories), and the photo credits page lists.
// Photos from Wikimedia Commons, cropped to 3:2 (900 x 600) in public/stories/<id>.jpg. Most licences ask for the author's
// name, so every photo is credited on /photo-credits. focus = how far down the photo its subject sits (CSS object-position).
// shade = how strong the dark shade behind the hero words is for that photo (never below the 0.65 the words were checked at).
export type PlaceKind = 'temple' | 'history' | 'hill' | 'water' | 'sea';
export interface StoryPlace {
  id: string; name: string; type: PlaceKind; focus: number; shade: number;
  author: string; licence: string; licenceUrl: string; source: string;
}

export const STORY_PLACES: readonly StoryPlace[] = [
  {"id":"madurai","name":"Madurai","type":"temple","focus":30,"shade":0.7,"author":"MADHURANTHAKAN JAGADEESAN","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:S-TN-34_Meenakshi_Amman_Temple_South_Gopuram_enriched_with_delicate_Stucco_works.jpg"},
  {"id":"thanjavur","name":"Thanjavur","type":"temple","focus":45,"shade":0.65,"author":"Original: Rainer Halama Derivative work: UnpetitproleX","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Brihadisvara_Temple_during_Maha_Shivaratri-WUS03611_(edit).jpg"},
  {"id":"rameswaram","name":"Rameswaram","type":"temple","focus":45,"shade":0.65,"author":"Shaswat Nimesh","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Pamban_Bridge_Train_Passing.jpg"},
  {"id":"kanyakumari","name":"Kanyakumari","type":"sea","focus":35,"shade":0.65,"author":"N M Kowlagi","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:DSC016790_Thiruvalluvar_Statue,_Kanyakumari,_India.jpg"},
  {"id":"mahabalipuram","name":"Mahabalipuram","type":"history","focus":45,"shade":0.65,"author":"Bernard Gagnon","licence":"CC BY-SA 3.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/3.0","source":"https://commons.wikimedia.org/wiki/File:Shore_Temple_01.jpg"},
  {"id":"ooty","name":"Ooty","type":"hill","focus":55,"shade":0.7,"author":"This Photo was taken by Timothy A. Gonsalves. Feel free to use my photos, but pl","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Tea_Fields_Nilgiris_Ranges_Mynala_Dec25_A7CR_09866.jpg"},
  {"id":"kodaikanal","name":"Kodaikanal","type":"hill","focus":45,"shade":0.7,"author":"KARTY JazZ","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Boating_in_Kodaikanal_Lake_with_Mist.jpg"},
  {"id":"trichy","name":"Trichy","type":"temple","focus":45,"shade":0.65,"author":"Vijayshinde107","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:ROCKFORT_TEMPLE,_Trichy.jpg"},
  {"id":"srirangam","name":"Srirangam","type":"temple","focus":30,"shade":0.7,"author":"RUPESH MAURYA","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Ranganathaswamy_temple_tiruchirappalli.jpg"},
  {"id":"kanchipuram","name":"Kanchipuram","type":"temple","focus":45,"shade":0.65,"author":"Bikash Das from bangalore, india","licence":"CC BY 2.0","licenceUrl":"https://creativecommons.org/licenses/by/2.0","source":"https://commons.wikimedia.org/wiki/File:7th_century_Sri_Kailashnathar_Temple_Kanchipuram_Tamil_Nadu_India_01_(11).jpg"},
  {"id":"chidambaram","name":"Chidambaram","type":"temple","focus":25,"shade":0.65,"author":"Matthew T Rader","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Nataraja_Temple_gopuram_artwork_in_Chidambaram,_Tamil_Nadu.jpg"},
  {"id":"tiruvannamalai","name":"Tiruvannamalai","type":"temple","focus":45,"shade":0.65,"author":"Adarsh Pidugu","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Arunachalam_temple_from_a_nearby_hill.jpg"},
  {"id":"palani","name":"Palani","type":"temple","focus":45,"shade":0.7,"author":"Spsarvana","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Palani_Murugan_Hill_Temple.jpg"},
  {"id":"tiruchendur","name":"Tiruchendur","type":"temple","focus":45,"shade":0.65,"author":"Ssriram mt","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Thiruchendur11.jpg"},
  {"id":"velankanni","name":"Velankanni","type":"temple","focus":40,"shade":0.65,"author":"Rejoy2003","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Velankanni_Church_2026.jpg"},
  {"id":"nagore","name":"Nagore","type":"temple","focus":40,"shade":0.65,"author":"Nagore Dargah Kalifa","licence":"CC0","licenceUrl":"http://creativecommons.org/publicdomain/zero/1.0/deed.en","source":"https://commons.wikimedia.org/wiki/File:Nagore_Dargah_Festival,_Five_Minnarah_Night_view.jpg"},
  {"id":"gangaikonda","name":"Gangaikonda Cholapuram","type":"history","focus":45,"shade":0.65,"author":"Mumbailensman","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Gangai_konda_cholapuram_temple_entrance_view.jpg"},
  {"id":"gingee","name":"Gingee Fort","type":"history","focus":45,"shade":0.65,"author":"Priasai","licence":"CC BY-SA 3.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/3.0","source":"https://commons.wikimedia.org/wiki/File:Gingee_Fort_hill.JPG"},
  {"id":"vellore","name":"Vellore Fort","type":"history","focus":45,"shade":0.65,"author":"Fahad Faisal","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Vellore_Fort_Tamil_Nadu-2.jpg"},
  {"id":"chettinad","name":"Chettinad","type":"history","focus":45,"shade":0.65,"author":"User:Karthick jack","licence":"CC BY-SA 3.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/3.0","source":"https://commons.wikimedia.org/wiki/File:The_Chettinad_palace_karaikudi_2013-09-07_00-11.jpg"},
  {"id":"dhanushkodi","name":"Dhanushkodi","type":"sea","focus":62,"shade":0.7,"author":"JVN5871","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Dhanushkodi_beach_1.jpg"},
  {"id":"hogenakkal","name":"Hogenakkal","type":"water","focus":45,"shade":0.65,"author":"Rangan Datta Wiki","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Hogenakkal_Falls_4.jpg"},
  {"id":"courtallam","name":"Courtallam","type":"water","focus":40,"shade":0.65,"author":"Bhandari Santhosh Kumar","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Kutralam_Water_Falls.jpg"},
  {"id":"valparai","name":"Valparai","type":"hill","focus":45,"shade":0.65,"author":"Kkdi63","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Tea_Estates_in_Valparai.jpg"},
  {"id":"yercaud","name":"Yercaud","type":"hill","focus":45,"shade":0.7,"author":"Riju K","licence":"CC BY-SA 2.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/2.0","source":"https://commons.wikimedia.org/wiki/File:Yercaud_lake.jpg"},
  {"id":"meghamalai","name":"Meghamalai","type":"hill","focus":45,"shade":0.65,"author":"Nrr1729","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Meghamalai_Tea_estate.jpg"},
  {"id":"suruli","name":"Chinna Suruli","type":"water","focus":45,"shade":0.65,"author":"அ.உமர் பாரூக்","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Chinna_suruli.jpg"},
  {"id":"kolli","name":"Kolli Hills","type":"hill","focus":45,"shade":0.75,"author":"Docku","licence":"CC BY-SA 3.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/3.0","source":"https://commons.wikimedia.org/wiki/File:Kolli_hills_forest.JPG"},
  {"id":"marina","name":"Chennai","type":"sea","focus":45,"shade":0.65,"author":"SlowPhoton","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Chennai_-_bird%27s-eye_view.jpg"},
  {"id":"pichavaram","name":"Pichavaram","type":"water","focus":45,"shade":0.65,"author":"Dheeraj Madala","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Pichavaram_mangrove_forest.jpg"},
  {"id":"mudumalai","name":"Mudumalai","type":"hill","focus":55,"shade":0.65,"author":"Timothy A. Gonsalves","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0","source":"https://commons.wikimedia.org/wiki/File:Tiger_Drinking_Pond_Mudumalai_Mar21_DSC01310.jpg"},
];

export const storyPhoto = (p: StoryPlace) => `/stories/${p.id}.jpg`;

/** All the places in a new order each visit; two of the same kind (two temples, two hills) never come one after another. */
export function storyOrder(random: () => number = Math.random): StoryPlace[] {
  const pool = [...STORY_PLACES];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  const out: StoryPlace[] = [];
  while (pool.length) {
    const last = out[out.length - 1];
    const i = pool.findIndex((p) => !last || p.type !== last.type);
    out.push(pool.splice(i < 0 ? 0 : i, 1)[0]!);
  }
  return out;
}
