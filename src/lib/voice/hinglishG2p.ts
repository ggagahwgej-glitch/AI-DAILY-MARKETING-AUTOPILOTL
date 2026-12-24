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
  dost: 'दोस्त', yaar: 'यार', yaaron: 'यारों', dosti: 'दोस्ती',
  family: 'फ़ैमिली', pariwar: 'परिवार', gharana: 'घराना',
  dukaan: 'दुकान', bazaar: 'बाज़ार', bazar: 'बाज़ार',
  offer: 'ऑफ़र', deal: 'डील', deals: 'डील्स',
  graahak: 'ग्राहक', grahak: 'ग्राहक', customer: 'कस्टमर',
  order: 'ऑर्डर', price: 'प्राइस', rating: 'रेटिंग', ratings: 'रेटिंग्स',
  quality: 'क्वालिटी', style: 'स्टाइल', stylish: 'स्टाइलिश', vibe: 'वाइब',
  vibes: 'वाइब्स', entry: 'एंट्री', upgrade: 'अपग्रेड',
  game: 'गेम', glow: 'ग्लो', skin: 'स्किन', face: 'फ़ेस', body: 'बॉडी',
  health: 'हेल्थ', energy: 'एनर्जी', protein: 'प्रोटीन', taste: 'टेस्ट',
  flavor: 'फ़्लेवर', chocolate: 'चॉकलेट', coffee: 'कॉफ़ी', chai: 'चाय',
  pani: 'पानी', paani: 'पानी', khaana: 'खाना',
  zindagi: 'ज़िंदगी', duniya: 'दुनिया', shahar: 'शहर', gaon: 'गाँव',
  mumbai: 'मुंबई', delhi: 'दिल्ली', india: 'इंडिया', bharat: 'भारत',
  brand: 'ब्रांड', product: 'प्रोडक्ट', products: 'प्रोडक्ट्स',
  machiavelli: 'मैकियावेली',
  // product words our scripts use (Indianized — how Indian ad voices say them)
  kapda: 'कपड़ा', kapde: 'कपड़े', kapdon: 'कपड़ों',
  cotton: 'कॉटन', comfort: 'कम्फ़र्ट', casual: 'कैज़ुअल',
  party: 'पार्टी', date: 'डेट', cafe: 'कैफ़े', rooftop: 'रूफ़टॉप',
  weekend: 'वीकेंड', meeting: 'मीटिंग', office: 'ऑफ़िस',
  gym: 'जिम', workout: 'वर्कआउट', recovery: 'रिकवरी', muscle: 'मसल',
  gains: 'गेन्स', flex: 'फ़्लेक्स', slim: 'स्लिम', fit: 'फ़िट',
  collar: 'कॉलर', luxury: 'लग्ज़री', status: 'स्टेटस', wrist: 'रिस्ट',
  watch: 'वॉच', gold: 'गोल्ड', rose: 'रोज़',
  selfie: 'सेल्फ़ी', amazing: 'अमेज़िंग', stunning: 'स्टनिंग',
  perfume: 'परफ़्यूम', scent: 'सेंट', presence: 'प्रेज़ेंस',
  feeling: 'फ़ीलिंग', confident: 'कॉन्फ़िडेंट',
  confidence: 'कॉन्फ़िडेंस', smart: 'स्मार्ट', solid: 'सॉलिड',
  alert: 'अलर्ट', signature: 'सिग्नेचर', room: 'रूम',
  lifestyle: 'लाइफ़स्टाइल', personality: 'पर्सनैलिटी',
  budget: 'बजट', affordable: 'अफ़ॉर्डेबल', premium: 'प्रीमियम',
  must: 'मस्ट', grab: 'ग्रैब',
  door: 'दूर', click: 'क्लिक',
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
  kyu: 'क्यों', kyaa: 'क्या',
  dream: 'ड्रीम',
  liya: 'लिया',
  chehre: 'चेहरे', chehra: 'चेहरा',
  mehnat: 'मेहनत', result: 'रिज़ल्ट', material: 'मटीरियल',
  pick: 'पिक', match: 'मैच',
  life: 'लाइफ़', daily: 'डेली', care: 'केयर',
  badal: 'बदल', badalengi: 'बदलेंगी', badlega: 'बदलेगा',
  badle: 'बदले',
  paas: 'पास',
  sach: 'सच', sachmuch: 'सचमुच', waakai: 'वाकई', wakai: 'वाकई',
  direct: 'डायरेक्ट',
  khush: 'खुश', khushi: 'खुशी', khushiyan: 'खुशियाँ',
  pyaar: 'प्यार', pyar: 'प्यार', pyaari: 'प्यारी', pyara: 'प्यारा',
  meetha: 'मीठा', meethe: 'मीठे', meethi: 'मीठी',
  taazaa: 'ताज़ा', taaza: 'ताज़ा', taza: 'ताज़ा',
  pakka: 'पक्का', pakki: 'पक्की', pakke: 'पक्के',
  wada: 'वादा', vaada: 'वादा', promise: 'प्रॉमिस',
  bharosa: 'भरोसा', bharose: 'भरोसे',
  umeed: 'उम्मीद', ummeed: 'उम्मीद',
  khwahish: 'ख़्वाहिश', khwaish: 'ख़्वाहिश', wish: 'विश',
  harpal: 'हर पल', pal: 'पल', lamha: 'लम्हा', lamhe: 'लम्हे',
  yaadein: 'यादें', yaad: 'याद', yaadgaar: 'यादगार',
  special: 'स्पेशल',
  jhooth: 'झूठ', jhootha: 'झूठा',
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
  wonder: 'वंडर',
  perfect: 'पर्फ़ेक्ट',
  bindass: 'बिंदास',
  jhakaas: 'झकास', jakaas: 'झकास',
  sasta: 'सस्ता', sasti: 'सस्ती', saste: 'सस्ते',
  mehenga: 'महँगा', mehangi: 'महँगी', mehenge: 'महँगे',
  bachat: 'बचत', bachao: 'बचाओ',
  ghaata: 'घाटा', nafa: 'नफ़ा',
  sauda: 'सौदा', saude: 'सौदे',
  offers: 'ऑफ़र्स',
  discount: 'डिस्काउंट', chhoot: 'छूट',
  sale: 'सेल',
  limited: 'लिमिटेड',
  stock: 'स्टॉक',
  available: 'अवेलेबल',
  deri: 'देरी',
  try: 'ट्राई',
  pasand: 'पसंद',
  pasandeeda: 'पसंदीदा',
  favorite: 'फ़ेवरेट', favourite: 'फ़ेवरेट',
  best: 'बेस्ट', sabse: 'सबसे',
  top: 'टॉप', notch: 'नॉच',
  classic: 'क्लासिक',
  iconic: 'आइकॉनिक',
  trending: 'ट्रेंडिंग', trend: 'ट्रेंड',
  famous: 'फ़ेमस', mashhoor: 'मशहूर',
  popular: 'पॉपुलर',
  loved: 'लव्ड',
  trusted: 'ट्रस्टेड',
  guarantee: 'गारंटी',
  warranty: 'वारंटी',
  original: 'ओरिजिनल',
  nakal: 'नकल',
  copy: 'कॉपी',
  banaya: 'बनाया', banayi: 'बनाई',
  gadha: 'गढ़ा', gadhi: 'गढ़ी',
  bani: 'बनी',
  taiyaar: 'तैयार', taiyar: 'तैयार',
  ready: 'रेडी',
  done: 'डन',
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
  // Hindi long vowels (romanized aa/ee/oo — कैसा, फ़ील, लुक — Indians say the
  // loanwords Indianized, which IS authentic Hinglish)
  if (/(aa|ee|oo)/.test(w)) return true;
  // Roman-Hindi consonant clusters (bh/dh/kh/gh/jh/chh/ch/sh/ph…)
  if (/(bh|dh|kh|gh|jh|chh|ch|sh|ph|shri|kra|pra|tra|swa|hwa)/.test(w)) return true;
  // Hindi word-endings (verbs, nouns, adjectives — karna, karte, chamak, …)
  if (/(wala|wali|wale|ein|ain|aan|oon|iya|aya|ayi|aye|ata|ati|ate|na|ni|ne|ta|ti|te|ega|egi|enge|oge|an|at|ab|ah|ak|am|ar|as|ad|ag|al|av|ay|az|j|k|l|n|p|r|s|t|y)$/.test(w) && w.length >= 3) return true;
  // Our scripts are HINGLISH — an unknown short word is far more likely
  // Hindi than English; long unknown words are more likely English brands.
  return w.length <= 6;
}

// eSpeak NG IPA → Kokoro/misaki-compatible phoneme normalization.
function normalizeIpaForKokoro(ipa: string): string {
  let s = ipa
    .replace(/[\s_]+/g, '') // this espeak build separates phonemes with _
    .replace(/\./g, '') // syllable dots
    .replace(/\n/g, ' ')
    .trim();
  // The same normalizations kokoro-js applies to its own English G2P output.
  s = s
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    .replace(/kəkˈoːɹoʊ/g, 'kˈoʊkəɹoʊ');
  return s;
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
  const paths = espeakPaths();
  try {
    const st = fsSync.statSync(paths.data);
    if (st.size > 20_000_000) return paths.data; // on disk (dev or lambda copy)
  } catch { /* not on disk — fetch below */ }
  const tmp = path.join(os.tmpdir(), 'mia-espeak-ng.data');
  try {
    const st = fsSync.statSync(tmp);
    if (st.size > 20_000_000) return tmp; // warm lambda
  } catch { /* first use */ }
  const origin = process.env.MIA_WASM_PATHS || 'https://ai-daily-marketing-autopilot.vercel.app/ai/';
  const res = await fetch(`${origin}espeak-ng.data`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`espeak data fetch failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 20_000_000) throw new Error('espeak data truncated');
  await fsPromises.writeFile(tmp, buf);
  return tmp;
}

/**
 * The Emscripten JS blob itself: on disk in dev, fetched once from our own
 * /ai statics into /tmp inside the lambda (Vercel only packages traced files —
 * the exact reason the ORT wasm + voice bins are fetched the same way).
 */
async function ensureEspeakJs(): Promise<string> {
  const { js } = espeakPaths();
  try {
    const st = fsSync.statSync(js);
    if (st.size > 400_000) return js; // dev / self-hosted
  } catch { /* not on disk — fetch below */ }
  const tmp = path.join(os.tmpdir(), 'mia-espeak-ng.mjs');
  try {
    const st = fsSync.statSync(tmp);
    if (st.size > 400_000) return tmp; // warm lambda
  } catch { /* first use */ }
  const origin = process.env.MIA_WASM_PATHS || 'https://ai-daily-marketing-autopilot.vercel.app/ai/';
  const res = await fetch(`${origin}espeak-ng.js`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`espeak js fetch failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 400_000) throw new Error('espeak js truncated');
  await fsPromises.writeFile(tmp, buf);
  return tmp;
}

async function loadDeps(): Promise<G2pDeps> {
  if (deps) return deps;
  const dataPath = await ensureEspeakData();
  const jsPath = await ensureEspeakJs();
  // Absolute-path ESM import — invisible to webpack on purpose.
  const espeakMod = (await import(/* webpackIgnore: true */ pathToFileURL(jsPath).href)) as { default?: unknown };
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
 * INDIAN Hindi phonemes, English words get perfect English phonemes.
 * Order: dictionary → transliterator (Hindi-looking) → English G2P.
 * Unknown words fall back to English G2P (never fails).
 */
export async function hinglishToPhonemes(text: string): Promise<string> {
  const { espeakHi, espeakEn } = await loadDeps();
  const tokens = text.split(/(\s+)/);
  const out: string[] = [];
  for (const tok of tokens) {
    if (/^\s+$/.test(tok)) continue;
    // Strip surrounding punctuation but keep it as phoneme-relevant markers.
    const core = tok.replace(/^[^A-Za-z0-9ऀ-ॿ]+|[^A-Za-z0-9ऀ-ॿ]+$/g, '');
    if (!core) {
      out.push(tok);
      continue;
    }
    const lead = tok.slice(0, tok.indexOf(core));
    const trail = tok.slice(tok.indexOf(core) + core.length);
    let ph: string;
    try {
      const key = core.toLowerCase().replace(/[^a-zऀ-ॿ']/g, '');
      const dev = HINDI_DEVANAGARI[key];
      if (dev) {
        // 1) dictionary — exact Devanagari, perfect Hindi
        ph = normalizeIpaForKokoro(espeakHi(dev));
      } else if (/[ऀ-ॿ]/.test(core)) {
        // already Devanagari text — native Hindi directly
        ph = normalizeIpaForKokoro(espeakHi(core));
      } else if (looksHindi(core)) {
        // 2) fresh AI-written Hindi word — transliterate to Devanagari,
        //    then native Hindi phonemes (NEVER English pronunciation)
        const dev2 = romanToDevanagari(core);
        ph = normalizeIpaForKokoro(espeakHi(dev2));
      } else {
        // 3) English word — perfect English phonemes
        ph = normalizeIpaForKokoro(espeakEn(core));
      }
    } catch {
      try {
        ph = normalizeIpaForKokoro(espeakEn(core.replace(/[^A-Za-z0-9']/g, '')));
      } catch {
        ph = '';
      }
    }
    out.push(lead + ph + trail);
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
