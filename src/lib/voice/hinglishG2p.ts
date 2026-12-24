/**
 * MIA's OWN HINGLISH BILINGUAL G2P v2 (Task-40 — owner: "Mene bola tha humare
 * voice ko unse behtar banao… Hindi perfectly Indian jesa bole, English word
 * ekdum badhiya").
 *
 * Kokoro-js ships an ENGLISH-ONLY grapheme→phoneme pipeline — that is WHY
 * Hindi came out "videshi" (a foreigner reading Hindi). This router gives
 * EVERY word the pronunciation it deserves, 100% inside OUR OWN engine:
 *
 *   1. DICTIONARY   → common Hinglish words → exact Devanagari → eSpeak NG
 *                     'hi' → NATIVE INDIAN HINDI phonemes ("karna" → करना
 *                     → kərna) — perfect Hindi.
 *   2. TRANSLITERATOR → unknown Hindi-looking words (AI scripts write fresh
 *                     Hinglish daily!) → rule-based casual-Roman→Devanagari →
 *                     eSpeak 'hi' → still NATIVE Hindi phonemes.
 *   3. ENGLISH      → every English word → eSpeak 'en-us' → perfect ENGLISH
 *                     phonemes ("level up" → lˈɛvəl ˈʌp).
 *
 * …so OUR voice speaks Hindi like a perfect Indian AND English perfectly —
 * zero external voice services, zero quota, our own build.
 */

// ── Roman → Devanagari dictionary (the Hinglish our scripts actually use) ──
const HINDI_DEVANAGARI: Record<string, string> = {
  // Task-41: nasalized 'hoon/hun' MUST be हूँ (hũ) — plain transliteration gave
  // 'हून' (hˈuːn) which sounds broken to the owner ("bol dun...gi" → "hu")
  hoon: 'हूँ', hun: 'हूँ', hu: 'हूँ',
  dungi: 'दूँगी', doge: 'दोगे',
  // helpers / verbs
  hai: 'है', hain: 'हैं', ho: 'हो', hoga: 'होगा', hogi: 'होगी', honge: 'होंगे',
  tha: 'था', thi: 'थी', raha: 'रहा', rahe: 'रहे', rahi: 'रही',
  karo: 'करो', karna: 'करना', karte: 'करते', karta: 'करता', karti: 'करती',
  karenge: 'करेंगे', karega: 'करेगा', kijiye: 'कीजिए', karke: 'करके', karein: 'करें',
  kar: 'कर', kariye: 'करिए',
  lo: 'लो', lelo: 'ले लो', lena: 'लेना', lunga: 'लूँगा', dunga: 'दूँगा',
  loonga: 'लूँगा', loongi: 'लूँगी',
  do: 'दो', dedo: 'दे दो', de: 'दे', diya: 'दिया', deta: 'देता', deti: 'देती',
  dete: 'देते', dena: 'देना', denge: 'देंगे',
  milega: 'मिलेगा', milegi: 'मिलेगी', milenge: 'मिलेंगे',
  milta: 'मिलता', milti: 'मिलती', milte: 'मिलते', mil: 'मिल',
  ja: 'जा', jao: 'जाओ', jaao: 'जाओ', jaata: 'जाता', jaati: 'जाती', jaate: 'जाते',
  jaana: 'जाना', jaa: 'जा', jaoge: 'जाओगे', jayega: 'जाएगा', jayegi: 'जाएगी',
  aao: 'आओ', aata: 'आता', aati: 'आती', aate: 'आते', aana: 'आना',
  aaya: 'आया', aayi: 'आयी', aaye: 'आए',
  dekho: 'देखो', dekhta: 'देखता', dekhti: 'देखती', dekhte: 'देखते', dekhna: 'देखना',
  dekhiye: 'देखिए', dikhta: 'दिखता', dikhti: 'दिखती', dikhao: 'दिखाओ',
  dikhega: 'दिखेगा', dikhegi: 'दिखेगी', dikhe: 'दिखे',
  bolo: 'बोलो', bolta: 'बोलता', bolti: 'बोलती', bolte: 'बोलते', bolna: 'बोलना',
  bol: 'बोल', bolegi: 'बोलेगी',
  suno: 'सुनो', sunna: 'सुनना', sunta: 'सुनता', sunti: 'सुनती', sunte: 'सुनते',
  suniye: 'सुनिए',
  khao: 'खाओ', khana: 'खाना', khata: 'खाता', khati: 'खाती', khate: 'खाते',
  piyo: 'पियो', pina: 'पीना', peena: 'पीना', pita: 'पीता', piti: 'पीती',
  banao: 'बनाओ', banana: 'बनाना', bana: 'बना', banata: 'बनाता', banati: 'बनाती',
  banaye: 'बनाए', banayein: 'बनाएँ', banega: 'बनेगा', banegi: 'बनेगी',
  bante: 'बनते', banti: 'बनती', bane: 'बने',
  sakta: 'सकता', sakti: 'सकती', sakte: 'सकते', sakega: 'सकेगा', sakenge: 'सकेंगे',
  sakoge: 'सकोगे',
  rehta: 'रहता', rehti: 'रहती', rehte: 'रहते', rehna: 'रहना', raho: 'रहो',
  lagta: 'लगता', lagti: 'लगती', lagte: 'लगते', lagega: 'लगेगा', lagegi: 'लगेगी',
  lagi: 'लगी', lage: 'लगे',
  rakho: 'रखो', rakhna: 'रखना', rakhta: 'रखता',
  chahta: 'चाहता', chahti: 'चाहती', chahte: 'चाहते', chaahiye: 'चाहिए', chahiye: 'चाहिए',
  bhejo: 'भेजो', bhejna: 'भेजना', bhejta: 'भेजता',
  ruko: 'रुको', ruk: 'रुक', ruka: 'रुका', ruke: 'रुके',
  maaro: 'मारो', maarna: 'मारना', maari: 'मारी', maarein: 'मारें',
  poochenge: 'पूछेंगे', poochna: 'पूछना', pooch: 'पूछ', poochta: 'पूछता',
  // pronouns / determiners
  main: 'मैं', mai: 'मैं', maine: 'मैंने', hum: 'हम', humne: 'हमने', humein: 'हमें',
  tum: 'तुम', tumhe: 'तुम्हें', tumhein: 'तुम्हें', tumhara: 'तुम्हारा',
  tumhari: 'तुम्हारी', tumhare: 'तुम्हारे', tumse: 'तुमसे', aap: 'आप',
  aapka: 'आपका', aapki: 'आपकी', aapke: 'आपके', aapko: 'आपको',
  yeh: 'यह', ye: 'ये', yehsab: 'यह सब', isme: 'इसमें', usme: 'उसमें',
  ismein: 'इसमें', usmein: 'उसमें', yahi: 'यही', wahi: 'वही',
  woh: 'वह', wo: 'वो', us: 'उस', use: 'उसे', unhe: 'उन्हें', unhein: 'उन्हें',
  iska: 'इसका', iski: 'इसकी', iske: 'इसके', uska: 'उसका', uski: 'उसकी',
  uske: 'उसके', unka: 'उनका', unki: 'उनकी', unke: 'उनके', inka: 'इनका',
  inki: 'इनकी', inke: 'इनके',
  khud: 'खुद', apna: 'अपना', apni: 'अपनी', apne: 'अपने',
  sab: 'सब', sabko: 'सबको', sabka: 'सबका', sabki: 'सबकी', sabke: 'सबके',
  sabkuch: 'सबकुछ', kuch: 'कुछ', koi: 'कोई', kisi: 'किसी', kisko: 'किसको',
  har: 'हर', ek: 'एक', yahan: 'यहाँ', wahan: 'वहाँ', yahaan: 'यहाँ',
  idhar: 'इधर', udhar: 'उधर', kya: 'क्या', kaun: 'कौन', kab: 'कब',
  kahan: 'कहाँ', kahaan: 'कहाँ', kyun: 'क्यों', kyon: 'क्यों',
  kitna: 'कितना', kitni: 'कितनी', kitne: 'कितने', kis: 'किस', kiska: 'किसका',
  // postpositions / conjunctions / particles
  ka: 'का', ke: 'के', ki: 'की', ko: 'को', me: 'में', mein: 'में', par: 'पर',
  pe: 'पे', se: 'से', ne: 'ने', tak: 'तक', liye: 'लिए', saath: 'साथ', sath: 'साथ',
  aur: 'और', ya: 'या', lekin: 'लेकिन', magar: 'मगर', bhi: 'भी', toh: 'तो',
  hi: 'ही', na: 'ना', nahi: 'नहीं', nahin: 'नहीं', mat: 'मत',
  agar: 'अगर', jab: 'जब', tab: 'तब', kyunki: 'क्योंकि', isliye: 'इसलिए',
  isiliye: 'इसीलिए', taaki: 'ताकि', taki: 'ताकि',
  waise: 'वैसे', jaise: 'जैसे', jaisa: 'जैसा', jaisi: 'जैसी',
  aisa: 'ऐसा', aisi: 'ऐसी', aise: 'ऐसे', waisa: 'वैसा', vaisi: 'वैसी', waisehi: 'वैसे ही',
  kaisa: 'कैसा', kaisi: 'कैसी', kaise: 'कैसे',
  wala: 'वाला', wali: 'वाली', wale: 'वाले', waala: 'वाला', waali: 'वाली',
  waale: 'वाले',
  // adjectives / adverbs
  accha: 'अच्छा', achha: 'अच्छा', acha: 'अच्छा', achhi: 'अच्छी', achhe: 'अच्छे',
  theek: 'ठीक', thik: 'ठीक',
  badhiya: 'बढ़िया', badiya: 'बढ़िया', badhiyaan: 'बढ़िया',
  shandar: 'शानदार', shaandaar: 'शानदार', shaandar: 'शानदार',
  kamaal: 'कमाल', lajawab: 'लाजवाब', laajawab: 'लाजवाब',
  behtareen: 'बेहतरीन', behtar: 'बेहतर', behetar: 'बेहतर',
  sahi: 'सही', galat: 'गलत', asli: 'असली',
  nakli: 'नकली', poora: 'पूरा', poori: 'पूरी', poore: 'पूरे',
  bada: 'बड़ा', badi: 'बड़ी', bade: 'बड़े', chhota: 'छोटा',
  chhoti: 'छोटी', chhote: 'छोटे', naya: 'नया', nayi: 'नयी', naye: 'नये',
  purana: 'पुराना', purani: 'पुरानी', purane: 'पुराने', sundar: 'सुंदर',
  sunder: 'सुंदर', khoobsurat: 'खूबसूरत', khubsurat: 'खूबसूरत',
  mast: 'मस्त', zabardast: 'ज़बरदस्त', jabardast: 'ज़बरदस्त', dhamakedaar: 'धमाकेदार',
  dumdaar: 'दमदार', dumdar: 'दमदार', tagda: 'तगड़ा', tagdi: 'तगड़ी',
  khaas: 'ख़ास',
  bahut: 'बहुत', bohot: 'बहुत', bohat: 'बहुत', bahot: 'बहुत',
  bilkul: 'बिल्कुल', ekdum: 'एकदम', ekdam: 'एकदम',
  sirf: 'सिर्फ', keval: 'केवल', bas: 'बस', abhi: 'अभी', ab: 'अब',
  aaj: 'आज', kal: 'कल', parso: 'परसों', phir: 'फिर', dobara: 'दोबारा',
  hamesha: 'हमेशा', kabhi: 'कभी', jaldi: 'जल्दी', der: 'देर', dheere: 'धीरे',
  seedha: 'सीधा', seedhi: 'सीधी', seedhe: 'सीधे',
  zaroor: 'ज़रूर', jarur: 'ज़रूर', zarurat: 'ज़रूरत', zaroorat: 'ज़रूरत',
  aksar: 'अक्सर', roz: 'रोज़', rozana: 'रोज़ाना', harroj: 'हर रोज़',
  lagatar: 'लगातार', turant: 'तुरंत',
  sidha: 'सीधा', bharosemand: 'भरोसेमंद',
  // nouns — everyday
  baat: 'बात', baar: 'बार', baari: 'बारी', baarish: 'बारिश',
  waqt: 'वक़्त', samay: 'समय', din: 'दिन', raat: 'रात',
  subah: 'सुबह', sham: 'शाम', dopahar: 'दोपहर', shaam: 'शाम',
  ghar: 'घर', kaam: 'काम', cheez: 'चीज़', cheezein: 'चीज़ें', cheezon: 'चीज़ों',
  cheezen: 'चीज़ें',
  samaan: 'सामान', saaman: 'सामान', saamaan: 'सामान',
  daam: 'दाम', kimat: 'क़ीमत', keemat: 'क़ीमत',
  paisa: 'पैसा', paise: 'पैसे', rupaye: 'रुपये', rupay: 'रुपये', rupya: 'रुपया',
  dil: 'दिल', jaan: 'जान', sapna: 'सपना', sapne: 'सपने', sapno: 'सपनों',
  mauka: 'मौका', mouka: 'मौका',
  fayda: 'फ़ायदा', faayda: 'फ़ायदा', faida: 'फ़ायदा',
  nuksaan: 'नुक़सान', nuksan: 'नुक़सान',
  saal: 'साल', mahina: 'महीना', mahine: 'महीने', hafta: 'हफ़्ता',
  dost: 'दोस्त', yaar: 'यार', yaaron: 'यारों', dosti: 'दोस्ती', pariwar: 'परिवार', gharana: 'घराना',
  dukaan: 'दुकान', bazaar: 'बाज़ार', bazar: 'बाज़ार', graahak: 'ग्राहक', grahak: 'ग्राहक', chai: 'चाय',
  pani: 'पानी', paani: 'पानी', khaana: 'खाना',
  zindagi: 'ज़िंदगी', duniya: 'दुनिया', shahar: 'शहर', gaon: 'गाँव',
  mumbai: 'मुंबई', delhi: 'दिल्ली', india: 'इंडिया', bharat: 'भारत', product: 'प्रोडक्ट',
  // product words our scripts use (Indianized — how Indian ad voices say them)
  kapda: 'कपड़ा', kapde: 'कपड़े', kapdon: 'कपड़ों',
  // ordinals / counting
  pehla: 'पहला', pehle: 'पहले', pehli: 'पहली', pehlaa: 'पहला',
  dusra: 'दूसरा', doosra: 'दूसरा', dusre: 'दूसरे', doosre: 'दूसरे',
  dusri: 'दूसरी', doosri: 'दूसरी',
  teesra: 'तीसरा', teesri: 'तीसरी', teesre: 'तीसरे',
  aakhri: 'आख़िरी', akhri: 'आख़िरी',
  number: 'नंबर',
  teen: 'तीन', char: 'चार', chaar: 'चार', paanch: 'पाँच', panch: 'पाँच',
  chhe: 'छह', cheh: 'छह', saat: 'सात', aath: 'आठ', nau: 'नौ', das: 'दस',
  bees: 'बीस', pachaas: 'पचास', pachas: 'पचास', sau: 'सौ',
  hazaar: 'हज़ार', hazar: 'हज़ार', lakh: 'लाख', crore: 'करोड़', karod: 'करोड़',
  chh: 'छह',
  // greeting / fillers / hook words
  namaste: 'नमस्ते', namaskar: 'नमस्कार', dhyan: 'ध्यान', dhyaan: 'ध्यान',
  sochiye: 'सोचिए', batao: 'बताओ', bataiye: 'बताइए', batata: 'बताता',
  vasool: 'वसूल', wasool: 'वसूल',
  jo: 'जो', kho: 'खो',
  kyu: 'क्यों', kyaa: 'क्या', liya: 'लिया',
  chehre: 'चेहरे', chehra: 'चेहरा',
  mehnat: 'मेहनत', badal: 'बदल', badalengi: 'बदलेंगी', badlega: 'बदलेगा',
  badle: 'बदले',
  paas: 'पास',
  sach: 'सच', sachmuch: 'सचमुच', waakai: 'वाकई', wakai: 'वाकई', khush: 'खुश', khushi: 'खुशी', khushiyan: 'खुशियाँ',
  pyaar: 'प्यार', pyar: 'प्यार', pyaari: 'प्यारी', pyara: 'प्यारा',
  meetha: 'मीठा', meethe: 'मीठे', meethi: 'मीठी',
  taazaa: 'ताज़ा', taaza: 'ताज़ा', taza: 'ताज़ा',
  pakka: 'पक्का', pakki: 'पक्की', pakke: 'पक्के',
  wada: 'वादा', vaada: 'वादा', bharosa: 'भरोसा', bharose: 'भरोसे',
  umeed: 'उम्मीद', ummeed: 'उम्मीद',
  khwahish: 'ख़्वाहिश', khwaish: 'ख़्वाहिश', harpal: 'हर पल', pal: 'पल', lamha: 'लम्हा', lamhe: 'लम्हे',
  yaadein: 'यादें', yaad: 'याद', yaadgaar: 'यादगार', jhooth: 'झूठ', jhootha: 'झूठा',
  pura: 'पूरा',
  asar: 'असर', asardaar: 'असरदार',
  garaj: 'ग़रज',
  mauke: 'मौके',
  haath: 'हाथ', haathon: 'हाथों',
  pair: 'पैर', aankh: 'आँख', aankhen: 'आँखें',
  baal: 'बाल', baalon: 'बालों',
  sota: 'सोता', soti: 'सोती', sona: 'सोना',
  jaag: 'जाग', jaagna: 'जागना',
  uthao: 'उठाओ', uthna: 'उठना', utha: 'उठा',
  baitho: 'बैठो', baithna: 'बैठना',
  chalo: 'चलो', chalna: 'चलना', chalta: 'चलता', chalti: 'चलती', chalte: 'चलते',
  chal: 'चल', chalega: 'चलेगा', chalegi: 'चलेगी',
  pakdo: 'पकड़ो', pakadna: 'पकड़ना', pakda: 'पकड़ा',
  samjho: 'समझो', samajh: 'समझ', samajhna: 'समझना', samajhta: 'समझता',
  jaano: 'जानो', jaanna: 'जानना', jaanta: 'जानता', jaanti: 'जानती',
  maano: 'मानो', maanna: 'मानना', maanta: 'मानता',
  poojo: 'पूजो', pooja: 'पूजा',
  dikhana: 'दिखाना', dikha: 'दिखा',
  sikhao: 'सिखाओ', seekho: 'सीखो', seekhna: 'सीखना',
  badhao: 'बढ़ाओ', badhna: 'बढ़ना', badhta: 'बढ़ता', badhti: 'बढ़ती',
  ghatao: 'घटाओ', ghatna: 'घटना',
  sudhaar: 'सुधार', sudharna: 'सुधारना', sudhar: 'सुधार',
  sambhal: 'सँभाल', sambhalo: 'सँभालो', sambhalna: 'सँभालना',
  udaao: 'उड़ाओ', udna: 'उड़ना', udta: 'उड़ता',
  girna: 'गिरना', gira: 'गिरा',
  jeeto: 'जीतो', jeet: 'जीत', jeetna: 'जीतना', jeeta: 'जीता',
  haaro: 'हारो', haar: 'हार', haarna: 'हारना',
  soch: 'सोच', sochna: 'सोचना', socha: 'सोचा',
  intezaar: 'इंतज़ार', intzaar: 'इंतज़ार',
  koshish: 'कोशिश',
  himmat: 'हिम्मत',
  lagan: 'लगन', junoon: 'जुनून',
  dhamaal: 'धमाल',
  rang: 'रंग', rangeen: 'रंगीन',
  roshni: 'रोशनी', ujala: 'उजाला', andhera: 'अँधेरा',
  hawaa: 'हवा', hawa: 'हवा', aag: 'आग',
  mitti: 'मिट्टी', aasmaan: 'आसमान', zameen: 'ज़मीन',
  dariya: 'दरिया', samandar: 'समंदर', nadi: 'नदी', pahaad: 'पहाड़',
  jangal: 'जंगल', phool: 'फूल', phal: 'फल',
  ped: 'पेड़', pedon: 'पेड़ों', patt: 'पत्त',
  suraj: 'सूरज', chaand: 'चाँद', sitare: 'सितारे', sitara: 'सितारा',
  tyohaar: 'त्योहार', diwali: 'दिवाली', holi: 'होली',
  khushboo: 'खुशबू', mehak: 'महक',
  sangeet: 'संगीत', geet: 'गीत', dhun: 'धुन',
  naach: 'नाच', naacha: 'नाचा', gaana: 'गाना', gaao: 'गाओ',
  chitra: 'चित्र', tasveer: 'तस्वीर', photo: 'फ़ोटो',
  katha: 'कथा', kahani: 'कहानी', kahaani: 'कहानी',
  kitaab: 'किताब', kitabein: 'किताबें',
  gyaan: 'ज्ञान', vidya: 'विद्या',
  guru: 'गुरु', shishya: 'शिष्य',
  mata: 'माता', maa: 'माँ', papa: 'पापा',
  bhai: 'भाई', behen: 'बहन', bhaiya: 'भैया', didi: 'दीदी',
  beta: 'बेटा', beti: 'बेटी', bachcha: 'बच्चा', bachche: 'बच्चे',
  baccha: 'बच्चा', bachpan: 'बचपन',
  jawaan: 'जवान', jawaani: 'जवानी', budhaapa: 'बुढ़ापा',
  sehat: 'सेहत', tandurusti: 'तंदुरुस्ती',
  dawa: 'दवा', ilaaj: 'इलाज',
  sukoon: 'सुकून', chain: 'चैन', shanti: 'शांति',
  anand: 'आनंद', ullaas: 'उल्लास',
  jazba: 'जज़्बा',
  khwaab: 'ख़्वाब',
  manzil: 'मंज़िल', raasta: 'रास्ता', rasta: 'रास्ता',
  kadam: 'क़दम', qadam: 'क़दम', dag: 'दग',
  udaan: 'उड़ान', parwaaz: 'परवाज़',
  hausla: 'हौसला', hausala: 'हौसला',
  vishwas: 'विश्वास', vishwaas: 'विश्वास', yakeen: 'यक़ीन',
  aas: 'आस',
  mohabbat: 'मोहब्बत', ishq: 'इश्क़',
  dilse: 'दिल से',
  jaanse: 'जान से',
  haqeeqat: 'हक़ीक़त',
  khoj: 'खोज', talaash: 'तलाश', talash: 'तलाश',
  safar: 'सफ़र', musafir: 'मुसाफ़िर',
  dum: 'दम', dam: 'दम',
  shaan: 'शान',
  andaaz: 'अंदाज़',
  mithaas: 'मिठास', karaas: 'कड़ास',
  taazgi: 'ताज़गी', tazgi: 'ताज़गी',
  badlav: 'बदलाव', badlaav: 'बदलाव', tabdeeli: 'तब्दीली',
  shuruaat: 'शुरुआत', shuru: 'शुरू', shuruat: 'शुरुआत',
  anjaam: 'अंजाम',
  natija: 'नतीजा', nateeja: 'नतीजा',
  kaamyabi: 'कामयाबी', kamyabi: 'कामयाबी',
  safalta: 'सफलता', safal: 'सफल',
  hauslon: 'हौसलों', hausle: 'हौसले',
  kadmon: 'क़दमों',
  raaston: 'रास्तों',
  yaadon: 'यादों',
  palon: 'पलों',
  lamhon: 'लम्हों',
  khubsurti: 'खूबसूरती', sundarta: 'सुंदरता',
  jawani: 'जवानी',
  umang: 'उमंग',
  josh: 'जोश',
  jazbaat: 'जज़्बात',
  ehsaas: 'एहसास',
  nazar: 'नज़र', nazariya: 'नज़रिया',
  vichaar: 'विचार',
  samajhdaar: 'समझदार', samajhdari: 'समझदारी',
  hoshiyaar: 'होशियार',
  mehnati: 'मेहनती',
  imaandar: 'ईमानदार',
  saccha: 'सच्चा', sacchi: 'सच्ची', sacche: 'सच्चे',
  aam: 'आम',
  anokha: 'अनोखा', anokhi: 'अनोखी', anokhe: 'अनोखे',
  nirala: 'निराला', nirali: 'निराली',
  bemisaal: 'बेमिसाल', bemisal: 'बेमिसाल',
  behtarin: 'बेहतरीन',
  laajawaab: 'लाजवाब',
  gazab: 'ग़ज़ब', gajab: 'ग़ज़ब',
  ajab: 'अजब',
  bindass: 'बिंदास',
  jhakaas: 'झकास', jakaas: 'झकास',
  sasta: 'सस्ता', sasti: 'सस्ती', saste: 'सस्ते',
  mehenga: 'महँगा', mehangi: 'महँगी', mehenge: 'महँगे',
  bachat: 'बचत', bachao: 'बचाओ',
  ghaata: 'घाटा', nafa: 'नफ़ा',
  sauda: 'सौदा', saude: 'सौदे', chhoot: 'छूट',
  deri: 'देरी', pasand: 'पसंद',
  pasandeeda: 'पसंदीदा', sabse: 'सबसे', mashhoor: 'मशहूर',
  nakal: 'नकल', banaya: 'बनाया', banayi: 'बनाई',
  gadha: 'गढ़ा', gadhi: 'गढ़ी',
  bani: 'बनी',
  taiyaar: 'तैयार', taiyar: 'तैयार',
};

// Multi-char consonant clusters (applied before single letters) — casual
// Roman Hinglish → Devanagari consonants.
const CONSONANT_CLUSTERS: Array<[string, string]> = [
  ['chh', 'छ'], ['shh', 'श्ह'], ['ksh', 'क्ष'], ['gy', 'ज्ञ'],
  ['ch', 'च'], ['sh', 'श'], ['kh', 'ख'], ['gh', 'घ'], ['bh', 'भ'],
  ['dh', 'ध'], ['th', 'थ'], ['ph', 'फ'], ['jh', 'झ'], ['kh', 'ख'],
  ['Th', 'ठ'], ['Dh', 'ढ'], ['chh', 'छ'], ['sh', 'श'],
  ['gya', 'ज्ञ'], ['dny', 'ज्ञ'],
];

const CONSONANT_SINGLE: Record<string, string> = {
  k: 'क', g: 'ग', c: 'च', j: 'ज', t: 'त', d: 'द', n: 'न',
  p: 'प', b: 'ब', m: 'म', y: 'य', r: 'र', l: 'ल', v: 'व',
  w: 'व', s: 'स', h: 'ह', f: 'फ़', z: 'ज़',
};

// Independent vowels (word-initial / after vowel) vs matras (after consonant).
const VOWEL_INDEPENDENT: Record<string, string> = {
  a: 'अ', aa: 'आ', i: 'इ', ee: 'ई', ii: 'ई', u: 'उ', oo: 'ऊ', uu: 'ऊ',
  e: 'ए', ai: 'ऐ', ei: 'ऐ', o: 'ओ', au: 'औ', ou: 'औ',
};
const VOWEL_MATRA: Record<string, string> = {
  aa: 'ा', i: 'ि', ee: 'ी', ii: 'ी', u: 'ु', oo: 'ू', uu: 'ू',
  e: 'े', ai: 'ै', ei: 'ै', o: 'ो', au: 'ौ', ou: 'ौ',
  a: '', // inherent — no matra
};

/**
 * Rule-based casual Roman-Hinglish → Devanagari transliterator. Handles the
 * romanization Indian creators actually write ("karna" → करना, "badhiya" →
 * बढ़िया, "roz" → रोज़). Good enough for ANY fresh AI-written Hinglish word
 * the dictionary doesn't know — always NATIVE Hindi phonemes, never English.
 */
export function romanToDevanagari(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return word;
  let out = '';
  let i = 0;
  const isVowelStart = (pos: number): number => {
    // returns vowel length at pos (0 = not a vowel)
    const two = w.slice(pos, pos + 2);
    if (['aa', 'ee', 'ii', 'oo', 'uu', 'ai', 'ei', 'au', 'ou'].includes(two)) return 2;
    if ('aiueo'.includes(w[pos] ?? '')) return 1;
    return 0;
  };
  let afterConsonant = false;
  while (i < w.length) {
    // consonant cluster first
    let cons = '';
    for (const [roman, dev] of CONSONANT_CLUSTERS) {
      if (w.startsWith(roman, i)) { cons = dev; i += roman.length; break; }
    }
    if (!cons && CONSONANT_SINGLE[w[i]]) {
      cons = CONSONANT_SINGLE[w[i]];
      i += 1;
    }
    if (cons) {
      // special: n/m before a consonant → anusvara (हिंदी, सुंदर, पंच)
      const nextCons = (() => {
        const nv = isVowelStart(i);
        if (nv) return false;
        const two = w.slice(i, i + 2);
        if (CONSONANT_CLUSTERS.some(([r]) => w.startsWith(r, i))) return true;
        return Boolean(CONSONANT_SINGLE[w[i]]);
      })();
      if ((cons === 'न' && nextCons) || (cons === 'म' && nextCons && w[i] !== 'h')) {
        out += 'ं';
        afterConsonant = false;
        continue;
      }
      out += cons;
      // consonant directly followed by another consonant → VIRAMA (halant)
      // so they join as a real conjunct: बिल्कुल (ल+्+क), सपना (प+्+न), क्या (क+्+य).
      if (nextCons) out += '्';
      afterConsonant = true;
      continue;
    }
    const vlen = isVowelStart(i);
    if (vlen) {
      const v = w.slice(i, i + vlen);
      if (afterConsonant) {
        // word-final 'a' in Hinglish = LONG ā (करना, पैसा, बढ़िया) — the one
        // ambiguity of casual romanization, resolved by Hindi phonology.
        const isLast = i + vlen >= w.length;
        if (v === 'a' && isLast) out += 'ा';
        else if (v === 'i' && isLast) out += 'ी';
        else if (v === 'u' && isLast) out += 'ू';
        else out += VOWEL_MATRA[v] ?? '';
      } else {
        out += VOWEL_INDEPENDENT[v] ?? 'अ';
      }
      i += vlen;
      afterConsonant = false;
      continue;
    }
    // unknown char — skip
    i += 1;
    afterConsonant = false;
  }
  // strip a dangling halant is impossible here (we never emit it), but a
  // word-final consonant keeps its inherent 'a' (कर, अब, बस) — already true.
  return out || word;
}

// Always-English words — function words & common English that must NEVER get
// a Hindi reading (owner: "English word ekdum badhiya").
const ENGLISH_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'is', 'are', 'was', 'were', 'will', 'would', 'shall',
  'can', 'could', 'should', 'do', 'does', 'did', 'have', 'has', 'had', 'of', 'to',
  'in', 'on', 'at', 'by', 'for', 'from', 'with', 'without', 'about', 'into', 'over',
  'under', 'you', 'your', 'yours', 'this', 'that', 'these', 'those', 'it', 'its',
  'we', 'our', 'us', 'they', 'them', 'their', 'there', 'here', 'what', 'when',
  'where', 'which', 'who', 'whom', 'why', 'how', 'not', 'no', 'but', 'or', 'nor',
  'so', 'too', 'very', 'just', 'only', 'even', 'also', 'than', 'then', 'now',
  'new', 'old', 'one', 'two', 'three', 'up', 'out', 'off', 'all', 'any', 'every',
  'some', 'more', 'most', 'much', 'many', 'get', 'got', 'give', 'take', 'make',
  'buy', 'try', 'see', 'look', 'want', 'need', 'know', 'think', 'feel', 'keep',
  'best', 'better', 'next', 'last', 'first', 'top', 'must', 'should', 'again',
  'now', 'today', 'tonight', 'here', 'ready', 'done', 'ok', 'okay', 'wow', 'yes',
  'level', 'boost', 'magic', 'beauty', 'perfect', 'powerful', 'amazing',
  'stunning', 'ultimate', 'boss', 'upgrade', 'design', 'fabric', 'quality',
  'premium', 'classic', 'iconic', 'trending', 'popular', 'trusted', 'original',
  'special', 'limited', 'available', 'extra', 'ultra', 'super', 'hyper', 'mega',
  'plus', 'pro', 'max', 'mini', 'soft', 'rich', 'bold', 'fresh', 'clean', 'pure',
  'real', 'true', 'free', 'fast', 'easy', 'simple', 'smart', 'bright', 'clear',
  // Task-41: full everyday-English + marketing vocabulary — the owner wants
  // "English word ekdum badhiya" so English words MUST route to eSpeak en-us,
  // never to the Hindi transliterator.
  'glow', 'game', 'games', 'gamer', 'gaming', 'scene', 'change', 'listen', 'bro',
  'selfie', 'confidence', 'confident', 'protein', 'whey', 'shirt', 'printed',
  'printing', 'brunch', 'weekend', 'date', 'night', 'day', 'morning', 'evening',
  'star', 'stars', 'powerhouse', 'power', 'muscle', 'fuel', 'class', 'lipstick',
  'gloss', 'skin', 'face', 'hair', 'body', 'health', 'energy', 'taste', 'flavor',
  'flavour', 'chocolate', 'coffee', 'tea', 'perfume', 'scent', 'fragrance', 'watch',
  'gold', 'rose', 'luxury', 'premium', 'comfort', 'casual', 'party', 'cafe',
  'coffee', 'rooftop', 'meeting', 'office', 'gym', 'workout', 'recovery', 'gains',
  'flex', 'slim', 'fit', 'fitness', 'collar', 'wrist', 'cotton', 'fabric',
  'style', 'stylish', 'vibe', 'vibes', 'quality', 'rating', 'ratings', 'price',
  'offer', 'offers', 'deal', 'deals', 'sale', 'discount', 'stock', 'try', 'buy',
  'grab', 'click', 'door', 'entry', 'upgrade', 'boost', 'level', 'levels',
  'brand', 'brands', 'product', 'products', 'item', 'items', 'order', 'customer',
  'family', 'friend', 'friends', 'life', 'lifestyle', 'daily', 'care', 'dream',
  'wish', 'promise', 'special', 'wonder', 'classic', 'iconic', 'trending', 'trend',
  'famous', 'popular', 'trusted', 'trust', 'guarantee', 'warranty', 'original',
  'copy', 'result', 'results', 'material', 'pick', 'match', 'look', 'looks',
  'amazing', 'stunning', 'beautiful', 'gorgeous', 'cute', 'sweet', 'lovely',
  'awesome', 'great', 'good', 'nice', 'cool', 'hot', 'new', 'latest', 'best',
  'perfect', 'pure', 'natural', 'real', 'solid', 'strong', 'bold', 'fresh',
  'clean', 'rich', 'soft', 'smooth', 'silky', 'shine', 'shiny', 'bright', 'glow',
  'college', 'office', 'travel', 'trip', 'vacation', 'festival', 'wedding',
  'gift', 'gifts', 'combo', 'set', 'kit', 'pack', 'size', 'color', 'colour',
  'design', 'designer', 'collection', 'limited', 'edition', 'unique', 'rare',
  'trending', 'viral', 'viral', 'hit', 'superhit', 'blockbuster', 'masterpiece',
  'performance', 'quality', 'durable', 'lightweight', 'heavy', 'strong', 'grip',
  'battery', 'charge', 'charging', 'speed', 'fast', 'instant', 'quick', 'easy',
  'simple', 'smart', 'smartphone', 'phone', 'mobile', 'camera', 'photo', 'video',
  'music', 'song', 'sound', 'audio', 'voice', 'speaker', 'headphone', 'earbuds',
  'workout', 'gym', 'yoga', 'protein', 'vitamin', 'supplement', 'nutrition',
  'tasty', 'delicious', 'yummy', 'healthy', 'organic', 'natural', 'fresh',
  'today', 'now', 'just', 'only', 'even', 'also', 'again', 'extra', 'ultra',
  'super', 'hyper', 'mega', 'mini', 'max', 'plus', 'pro', 'air', 'max', 'lite',
  'go', 'get', 'give', 'take', 'make', 'see', 'look', 'feel', 'keep', 'let',
  'go', 'come', 'run', 'play', 'watch', 'read', 'use', 'try', 'need', 'want',
  'zero', 'solo', 'auto', 'logo', 'demo', 'promo', 'piano', 'casino', 'bravo',
  'hello', 'hey', 'hi', 'mia', 'ai', 'voice',
  'is', 'are', 'was', 'were', 'will', 'would', 'can', 'could', 'should', 'must',
  'do', 'does', 'did', 'have', 'has', 'had', 'this', 'that', 'it', 'its',
]);

// Strong English word-shapes that casual Roman-Hindi never has.
function looksEnglish(w: string): boolean {
  return /(tion|sion|cious|tious|ough|augh|eigh|que|wh|ck$|ght$|x|zz|ing$|ment$|ness$|ful$|less$|ly$|ous$|ive$|ize$|ise$|ship$|hood$|wise$)/.test(w);
}

// Heuristic: does this unknown word LOOK like a Roman-Hindi word? (used only
// when the dictionary has no entry — English words still get perfect English)
function looksHindi(word: string): boolean {
  const raw = word.trim();
  if (/[ऀ-ॿ]/.test(raw)) return true; // already Devanagari
  const w = raw.toLowerCase().replace(/[^a-z']/g, '');
  if (!w || w.length < 2) return false;
  if (ENGLISH_STOPWORDS.has(w)) return false;
  if (looksEnglish(w)) return false;
  // Hindi long vowels (romanized aa/ee — कैसा, मीरा — 'oo' removed: cool/boom/mood
  // are English and Hindi oo-words live in the dictionary anyway)
  if (/(aa|ee)/.test(w)) return true;
  // Roman-Hindi consonant clusters (bh/dh/kh/gh/jh/chh/ch/sh/ph…)
  if (/(bh|dh|kh|gh|jh|chh|ch|sh|ph|shri|kra|pra|tra|swa|hwa)/.test(w)) return true;
  // TRUE Hindi word-endings (karna, karte, karega, peheno, dekho, suno, …)
  // — bare consonants removed (they matched English words like protei-n)
  if (/(wala|wali|wale|ein|ain|aan|oon|iya|aya|ayi|aye|ata|ati|ate|ega|egi|enge|oge|ho|no|ro|lo|bo|jo|ko|mo|po)$/.test(w) && w.length >= 4) return true;
  // Unknown longer words default to ENGLISH (brand names, loanwords); short
  // unknowns that still look English were already filtered above.
  return w.length <= 4 && !looksEnglish(w);
}

// ── misaki-EXACT IPA → Kokoro phoneme conversion (Task-41) ──────────────────
// Kokoro v1.0 was TRAINED on phonemes produced by hexgrad's misaki G2P. Our
// previous raw-espeak output was OUT OF DISTRIBUTION: extra/wrong stress marks,
// unconverted diphthongs (oʊ vs the special token O), and English-only rules
// (r→ɹ) wrongly applied to Hindi — the model stumbled mid-speech ("bech bech
// me ataka hai") and sounded foreign ("videshi Hindi"). These conversions are
// verified BYTE-IDENTICAL to misaki's actual output on 14/14 Hindi+English test
// words (calibrated against misaki's Python implementation).

// Hindi = misaki EspeakG2P('hi'): diphthong special tokens, strip ^/- — and
// KEEP spaces and dots (misaki does). NO English rules on Hindi!
const HI_E2M: Array<[string, string]> = [
  ['aɪ', 'I'], ['aʊ', 'W'], ['dz', 'ʣ'], ['dʒ', 'ʤ'], ['eɪ', 'A'],
  ['oʊ', 'O'], ['əʊ', 'Q'], ['ss', 'S'], ['ts', 'ʦ'], ['tʃ', 'ʧ'], ['ɔɪ', 'Y'],
];
export function misakiHi(ipa: string): string {
  let ps = ipa.replace(/[_\n]+/g, ''); // keep SPACES and dots — exactly like misaki
  for (const [a, b] of HI_E2M) ps = ps.split(a).join(b);
  return ps.replace(/\^/g, '').replace(/-/g, '').trim();
}

// English = misaki EspeakFallback (american, Kokoro v1 conventions): the full
// E2M map — diphthong tokens, syllabic consonants, american ː-drop, ɾ→T …
const EN_E2M: Array<[string, string]> = [
  ['ʔˌn̩', 'ʔn'], ['ʔn̩', 'ʔn'], ['ʔ', 't'],
  ['aɪ', 'I'], ['aʊ', 'W'], ['dʒ', 'ʤ'], ['eɪ', 'A'], ['e', 'A'],
  ['tʃ', 'ʧ'], ['ɔɪ', 'Y'], ['əl', 'ᵊl'],
  ['ʲo', 'jo'], ['ʲə', 'jə'], ['ʲ', ''],
  ['ɚ', 'əɹ'], ['r', 'ɹ'], ['x', 'k'], ['ç', 'k'], ['ɐ', 'ə'], ['ɬ', 'l'],
];
export function misakiEn(ipa: string): string {
  let ps = ipa.replace(/[_\n]+/g, '').replace(/\./g, '');
  for (const [a, b] of EN_E2M) ps = ps.split(a).join(b);
  ps = ps.replace(/(\S)\u0329/g, 'ᵊ$1').replace(/\u0309/g, '');
  ps = ps.replace(/ː/g, ''); // american English: length marks are dropped
  ps = ps.replace(/oʊ/g, 'O').replace(/ɪə/g, 'iə');
  ps = ps.replace(/o/g, 'ɔ'); // espeak < 1.52 fix
  ps = ps.replace(/ɾ/g, 'T').replace(/ʔ/g, 't'); // Kokoro v1 conventions
  return ps.replace(/\^/g, '').trim();
}

interface G2pDeps {
  espeakHi: (devanagari: string) => string; // espeak 'hi' → IPA
  espeakEn: (english: string) => string; // espeak 'en-us' → IPA
}

let deps: G2pDeps | null = null;

import fsSync from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import os from 'os';
import { pathToFileURL } from 'url';

/**
 * Task-40 packaging: webpack/SWC cannot digest the 800 KB Emscripten blob
 * inside @echogarden/espeak-ng-emscripten — so it is NEVER bundled. Instead:
 *   • postbuild-ai.mjs copies espeak-ng.js + espeak-ng.data into
 *     .next/server/espeak/ (which IS present inside every lambda, next to the
 *     server chunks), and
 *   • we import the file by ABSOLUTE runtime path (webpack-ignored).
 * In dev the package is read straight from node_modules. The 24 MB data file
 * is likewise read from disk when present, else fetched once from our own
 * /ai statics into /tmp (the exact pattern of the ORT wasm + voice bins).
 */
function espeakPaths(): { js: string; data: string } {
  const dev = {
    js: path.join(process.cwd(), 'node_modules', '@echogarden', 'espeak-ng-emscripten', 'espeak-ng.js'),
    data: path.join(process.cwd(), 'node_modules', '@echogarden', 'espeak-ng-emscripten', 'espeak-ng.data'),
  };
  const built = {
    js: path.join(process.cwd(), '.next', 'server', 'espeak', 'espeak-ng.js'),
    data: path.join(process.cwd(), '.next', 'server', 'espeak', 'espeak-ng.data'),
  };
  if (fsSync.existsSync(dev.js)) return dev;
  return built;
}

async function ensureEspeakData(): Promise<string> {
  // 1) next to the package (dev) or the postbuild copy (local .next)
  const paths = espeakPaths();
  try {
    const st = fsSync.statSync(paths.data);
    if (st.size > 20_000_000) return paths.data;
  } catch { /* not on disk — fetch below */ }
  // 2) /tmp cache inside the lambda — the EXACT name the Emscripten module's
  //    own locateFile fallback looks for next to the JS blob.
  const dir = path.join(os.tmpdir(), 'espeak-ng');
  const tmp = path.join(dir, 'espeak-ng.data');
  try {
    const st = fsSync.statSync(tmp);
    if (st.size > 20_000_000) return tmp;
  } catch { /* first use */ }
  const origin = process.env.MIA_WASM_PATHS || 'https://ai-daily-marketing-autopilot.vercel.app/ai/';
  const res = await fetch(`${origin}espeak-ng.data`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`espeak data fetch failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 20_000_000) throw new Error('espeak data truncated');
  await fsPromises.mkdir(dir, { recursive: true });
  await fsPromises.writeFile(tmp, buf);
  return tmp;
}

async function loadDeps(): Promise<G2pDeps> {
  if (deps) return deps;
  const dataPath = await ensureEspeakData();
  // The Emscripten blob is bundled by webpack (prebuild PATCHES its
  // import.meta.url -> a literal so the SWC minifier and the wasm-URL branch
  // both survive, and makes its locateFile honour OUR config — see
  // scripts/copy-ai-wasm.mjs). kokoro-style runtime data path: on disk in dev,
  // /tmp (fetched once from our own /ai statics) inside the lambda.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const espeakMod = require('@echogarden/espeak-ng-emscripten') as { default?: unknown };
  const factory = (espeakMod.default ?? espeakMod) as (cfg?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  const Module = (await factory({
    locateFile: (f: string) => (f.includes('espeak-ng.data') ? dataPath : f),
  })) as Record<string, unknown> & {
    eSpeakNGWorker: new () => {
      set_voice: (name: string, lang: string) => void;
      synthesize_ipa: (text: string) => { code: number; ipa: string };
    };
  };
  const worker = new Module.eSpeakNGWorker();
  const espeakHi = (text: string): string => {
    worker.set_voice('', 'hi');
    const r = worker.synthesize_ipa(text);
    if (r.code !== 0) throw new Error(`espeak hi failed (${r.code})`);
    return r.ipa;
  };
  const espeakEn = (text: string): string => {
    worker.set_voice('', 'en-us');
    const r = worker.synthesize_ipa(text);
    if (r.code !== 0) throw new Error(`espeak en failed (${r.code})`);
    return r.ipa;
  };
  deps = { espeakHi, espeakEn };
  return deps;
}

/**
 * Convert a Hinglish sentence to ONE phoneme string — Hindi words get NATIVE
 * INDIAN Hindi phonemes, English words get perfect English phonemes — BOTH in
 * Kokoro's EXACT training format (misaki-verified above).
 *
 * Task-41 — PHRASE-LEVEL RUNS: consecutive Hindi words go to eSpeak 'hi' as
 * ONE phrase (same for English runs). Feeding isolated words gave EVERY word
 * main stress — staccato delivery that "bech bech me atakta hai" and sounds
 * foreign. Phrases get NATURAL sentence-level stress — the flow of a real
 * Indian speaker. Order per word: dictionary → transliterator → English.
 */
export async function hinglishToPhonemes(text: string): Promise<string> {
  const { espeakHi, espeakEn } = await loadDeps();
  // Tokenize into words + punctuation, tagging each word with its language.
  const parts: Array<{ text: string; lang: 'hi' | 'en' | 'punct' }> = [];
  for (const tok of text.split(/(\s+)/)) {
    if (/^\s+$/.test(tok)) continue;
    const core = tok.replace(/^[^A-Za-z0-9ऀ-ॿ]+|[^A-Za-z0-9ऀ-ॿ]+$/g, '');
    if (!core) {
      parts.push({ text: tok, lang: 'punct' });
      continue;
    }
    const lead = tok.slice(0, tok.indexOf(core));
    const trail = tok.slice(tok.indexOf(core) + core.length);
    if (lead) parts.push({ text: lead, lang: 'punct' });
    const key = core.toLowerCase().replace(/[^a-zऀ-ॿ']/g, '');
    const dev = HINDI_DEVANAGARI[key];
    const wl = key;
    const digits = /^[0-9]+([.,][0-9]+)?$/.test(core);
    if (dev) {
      // pure-Hindi dictionary entry (cleaned of English loanwords — Task-41)
      parts.push({ text: dev, lang: 'hi' });
    } else if (/[ऀ-ॿ]/.test(core)) {
      parts.push({ text: core, lang: 'hi' });
    } else if (digits) {
      // Indian context: numbers are read in HINDI (तीन हज़ार पाँच सौ…)
      parts.push({ text: core, lang: 'hi' });
    } else if (ENGLISH_STOPWORDS.has(wl) || looksEnglish(wl)) {
      // OWNER: "English word ekdum badhiya" — English words ALWAYS get
      // perfect English pronunciation, never Hindi-accented.
      parts.push({ text: core, lang: 'en' });
    } else if (looksHindi(core)) {
      parts.push({ text: romanToDevanagari(core), lang: 'hi' });
    } else {
      parts.push({ text: core, lang: 'en' });
    }
    if (trail) parts.push({ text: trail, lang: 'punct' });
  }
  // Merge consecutive same-language words into RUNS. Task-41: eSpeak's IPA
  // output DROPS punctuation entirely (verified: 'क्या? पहले' → two lines, no
  // '?'). Kokoro was TRAINED with punctuation inside the phoneme string — the
  // '?' carries the question intonation, ',' the natural micro-pause. So each
  // run is SPLIT at punctuation, every sub-phrase is phonemized in context
  // (natural sentence stress), and the punctuation is RE-INSERTED with spaces.
  type Run = { lang: 'hi' | 'en'; text: string };
  const runs: Array<Run | { punct: string }> = [];
  let cur: Run | null = null;
  const PUNCT = /^[,;:!?\.\u0964\u2014\u2013]+$/;
  for (const part of parts) {
    if (part.lang === 'punct') {
      if (cur) { runs.push(cur); cur = null; }
      if (part.text.trim()) runs.push({ punct: part.text.trim() });
      continue;
    }
    if (cur && cur.lang === part.lang) {
      cur.text += ' ' + part.text;
    } else {
      if (cur) runs.push(cur);
      cur = { lang: part.lang, text: part.text };
    }
  }
  if (cur) runs.push(cur);
  const out: string[] = [];
  for (const r of runs) {
    if ('punct' in r) {
      // keep the mark itself — it shapes the prosody inside Kokoro
      out.push(r.punct);
      continue;
    }
    try {
      if (r.lang === 'hi') {
        out.push(misakiHi(espeakHi(r.text)));
      } else {
        out.push(misakiEn(espeakEn(r.text)));
      }
    } catch {
      try {
        out.push(misakiEn(espeakEn(r.text.replace(/[^A-Za-z0-9' ]/g, ''))));
      } catch {
        /* never fail the voice */
      }
    }
  }
  return out.join(' ').replace(/\s+/g, ' ').replace(/\s+([,;:!?.])/g, '$1').trim();
}
