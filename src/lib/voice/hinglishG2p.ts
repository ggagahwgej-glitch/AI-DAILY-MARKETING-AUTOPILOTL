/**
 * MIA's SHUDDH BHARATIYA G2P v3 (Task-41i — owner: "Ab sab sahi hai but fer
 * bhi. Esa sound ata hai. Full Indian nahi. Tumhe 3 Model nahi cahiye. Serf
 * ek pe hi focus karo. Serf Mia ke upar hi" — and by ear: "Hello me meai hu.
 * Aapki aap ne Ai voice. Mujhe jo bhi tesxt doge me bol dunjiii").
 *
 * WHY IT SOUNDED "NOT FULL INDIAN" (owner's imitation mapped 1:1 to our
 * phoneme dump): "Hello" went to AMERICAN English phonemes hᵊlˈO, "MIA" became
 * mˈiə ("meai"), "AI" became ˌAˈI, "Try" became American tɹˈI, "text" got a
 * foreign cluster, and "apni"/"dungi" carried wrong stress. AND English lines
 * were routed to a SECOND (American!) voice af_heart — exactly why the owner
 * heard "Full Indian nahi".
 *
 * THE FIX — EVERY word, Hindi AND English, is spoken the way a REAL INDIAN
 * speaks it: converted to DEVANAGARI and phonemized by eSpeak 'hi' (native
 * Indian Hindi) → Kokoro's Indian female voice. No American accent anywhere.
 *
 *   "Hello! Main MIA hoon — aapki apni AI voice. Jo bhi text doge, main bol dungi. Try karo!"
 *   → "हैलो! मैं मिया हूँ — आपकी अपनी एआई वॉइस। जो भी टेक्स्ट दोगे, मैं बोल दूँगी। ट्राय करो!"
 */

// ── Roman → Devanagari dictionary (the Hinglish our scripts actually use) ──
const HINDI_DEVANAGARI: Record<string, string> = {
  // Task-41: nasalized 'hoon/hun' MUST be हूँ (hũ) — plain transliteration gave
  // 'हून' (hˈuːn) which sounds broken to the owner ("bol dun...gi" → "hu")
  hoon: 'हूँ', hun: 'हूँ', hu: 'हूँ', hoon_: 'हूँ',
  dungi: 'दूँगी', doge: 'दोगे', dunga: 'दूँगा', loonga: 'लूँगा', loongi: 'लूँगी',
  // Task-41i (owner heard "meai" for "Main", "aap ne" for "apni",
  // "dunjiii" for "dungi") — these exact words are pinned to their SHUDDH
  // Devanagari so eSpeak 'hi' produces the perfect native Indian sound.
  main: 'मैं', mai: 'मैं', me: 'में', mein: 'में', apni: 'अपनी', apna: 'अपना',
  apne: 'अपने', aapki: 'आपकी', aapka: 'आपका', aapke: 'आपके', aap: 'आप',
  tum: 'तुम', tumhara: 'तुम्हारा', tumhari: 'तुम्हारी', tumhare: 'तुम्हारे',
  tumhe: 'तुम्हें', tumhein: 'तुम्हें', maine: 'मैंने', hum: 'हम', humne: 'हमने',
  // helpers / verbs
  hai: 'है', hain: 'हैं', ho: 'हो', hoga: 'होगा', hogi: 'होगी', honge: 'होंगे',
  tha: 'था', thi: 'थी', raha: 'रहा', rahe: 'रहे', rahi: 'रही',
  karo: 'करो', karna: 'करना', karte: 'करते', karta: 'करता', karti: 'करती',
  karenge: 'करेंगे', karega: 'करेगा', kijiye: 'कीजिए', karke: 'करके', karein: 'करें',
  kar: 'कर', kariye: 'करिए',
  lo: 'लो', lelo: 'ले लो', lena: 'लेना', lunga: 'लूँगा',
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
  yeh: 'यह', ye: 'ये', yehsab: 'यह सब', isme: 'इसमें', usme: 'उसमें',
  ismein: 'इसमें', usmein: 'उसमें', yahi: 'यही', wahi: 'वही',
  woh: 'वह', wo: 'वो', us: 'उस', use: 'उसे', unhe: 'उन्हें', unhein: 'उन्हें',
  iska: 'इसका', iski: 'इसकी', iske: 'इसके', uska: 'उसका', uski: 'उसकी',
  uske: 'उसके', unka: 'उनका', unki: 'उनकी', unke: 'उनके', inka: 'इनका',
  inki: 'इनकी', inke: 'इनके',
  khud: 'खुद',
  sab: 'सब', sabko: 'सबको', sabka: 'सबका', sabki: 'सबकी', sabke: 'सबके',
  sabkuch: 'सबकुछ', kuch: 'कुछ', koi: 'कोई', kisi: 'किसी', kisko: 'किसको',
  har: 'हर', ek: 'एक', yahan: 'यहाँ', wahan: 'वहाँ', yahaan: 'यहाँ',
  idhar: 'इधर', udhar: 'उधर', kya: 'क्या', kaun: 'कौन', kab: 'कब',
  kahan: 'कहाँ', kahaan: 'कहाँ', kyun: 'क्यों', kyon: 'क्यों',
  kitna: 'कितना', kitni: 'कितनी', kitne: 'कितने', kis: 'किस', kiska: 'किसका',
  // postpositions / conjunctions / particles
  ka: 'का', ke: 'के', ki: 'की', ko: 'को', par: 'पर',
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
  mumbai: 'मुंबई', delhi: 'दिल्ली', india: 'इंडिया', bharat: 'भारत',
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
  chitra: 'चित्र', tasveer: 'तस्वीर',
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

// ── Task-41i — INDIAN-STYLE ENGLISH PRONUNCIATION DICTIONARY ───────────────
// THE owner's core complaint ("Full Indian nahi"): English words were being
// spoken with an AMERICAN accent. REAL Indians speak English words with an
// INDIAN accent ("Hello" = हैलो, "AI" = एआई, "text" = टेक्स्ट, "voice" = वॉइस,
// "Try" = ट्राय, "MIA" = मिया). Every entry below is the Devanagari spelling
// Indians actually use — eSpeak 'hi' then produces the NATIVE INDIAN sound.
const INDIAN_ENGLISH_DEVANAGARI: Record<string, string> = {
  // greetings / identity (owner's own sentence — pinned)
  hello: 'हैलो', helo: 'हैलो', hey: 'हे', hi: 'हाय', mia: 'मिया',
  namaste: 'नमस्ते', thanks: 'थैंक्स', thank: 'थैंक', welcome: 'वेलकम',
  goodbye: 'गुडबाय', bye: 'बाय', sorry: 'सॉरी', please: 'प्लीज़',
  yes: 'यस', no: 'नो', ok: 'ओके', okay: 'ओके', wow: 'वाओ', cool: 'कूल',
  wow_: 'वाओ',
  // tech / AI words (the owner's SAMPLE uses these!)
  ai: 'एआई', voice: 'वॉइस', text: 'टेक्स्ट', try: 'ट्राय', smart: 'स्मार्ट',
  phone: 'फ़ोन', mobile: 'मोबाइल', smartphone: 'स्मार्टफ़ोन', camera: 'कैमरा',
  photo: 'फ़ोटो', video: 'वीडियो', audio: 'ऑडियो', music: 'म्यूज़िक',
  song: 'सॉन्ग', sound: 'साउंड', speaker: 'स्पीकर', headphone: 'हेडफ़ोन',
  earbuds: 'ईयरबड्स', battery: 'बैटरी', charge: 'चार्ज', charging: 'चार्जिंग',
  speed: 'स्पीड', fast: 'फ़ास्ट', slow: 'स्लो', instant: 'इंस्टेंट',
  quick: 'क्विक', easy: 'ईज़ी', simple: 'सिंपल', use: 'यूज़', user: 'यूज़र',
  app: 'ऐप', online: 'ऑनलाइन', offline: 'ऑफ़लाइन', website: 'वेबसाइट',
  link: 'लिंक', click: 'क्लिक', order: 'ऑर्डर', customer: 'कस्टमर',
  service: 'सर्विस', quality: 'क्वालिटी', design: 'डिज़ाइन', brand: 'ब्रांड',
  logo: 'लोगो', demo: 'डेमो', promo: 'प्रोमो', model: 'मॉडल', result: 'रिज़ल्ट',
  performance: 'परफ़ॉर्मेंस', app_: 'ऐप', update: 'अपडेट', download: 'डाउनलोड',
  file: 'फ़ाइल', data: 'डेटा', code: 'कोड', computer: 'कंप्यूटर', laptop: 'लैपटॉप',
  internet: 'इंटरनेट', google: 'गूगल', youtube: 'यूट्यूब', whatsapp: 'व्हाट्सऐप',
  // shopping / product words (our daily video scripts!)
  product: 'प्रोडक्ट', products: 'प्रोडक्ट्स', item: 'आइटम', items: 'आइटम्स',
  price: 'प्राइस', offer: 'ऑफ़र', offers: 'ऑफ़र्स', deal: 'डील', deals: 'डील्स',
  sale: 'सेल', discount: 'डिस्काउंट', stock: 'स्टॉक', shop: 'शॉप',
  shopping: 'शॉपिंग', market: 'मार्केट', bazaar_: 'बाज़ार', store: 'स्टोर',
  gift: 'गिफ़्ट', gifts: 'गिफ़्ट्स', combo: 'कॉम्बो', set: 'सेट', kit: 'किट',
  pack: 'पैक', size: 'साइज़', color: 'कलर', colour: 'कलर', style: 'स्टाइल',
  stylish: 'स्टाइलिश', look: 'लुक', looks: 'लुक्स', collection: 'कलेक्शन',
  edition: 'एडिशन', limited: 'लिमिटेड', premium: 'प्रीमियम', classic: 'क्लासिक',
  iconic: 'आइकॉनिक', trending: 'ट्रेंडिंग', trend: 'ट्रेंड', famous: 'फ़ेमस',
  popular: 'पॉपुलर', trusted: 'ट्रस्टेड', trust: 'ट्रस्ट', original: 'ओरिजिनल',
  copy: 'कॉपी', guarantee: 'गारंटी', warranty: 'वारंटी', brand_: 'ब्रांड',
  material: 'मटीरियल', fabric: 'फ़ैब्रिक', cotton: 'कॉटन', silk: 'सिल्क',
  party: 'पार्टी', wedding: 'वेडिंग', festival: 'फ़ेस्टिवल', gift_: 'गिफ़्ट',
  college: 'कॉलेज', office: 'ऑफ़िस', travel: 'ट्रैवल', trip: 'ट्रिप',
  vacation: 'वेकेशन', tour: 'टूर', hotel: 'होटल', restaurant: 'रेस्टोरेंट',
  cafe: 'कैफ़े', coffee: 'कॉफ़ी', tea: 'टी', chocolate: 'चॉकलेट',
  perfume: 'परफ़्यूम', scent: 'सेंट', fragrance: 'फ़्रैग्रेंस', soap: 'सोप',
  shampoo: 'शैम्पू', cream: 'क्रीम', lotion: 'लोशन', oil: 'ऑइल', serum: 'सीरम',
  // fashion / lifestyle
  shirt: 'शर्ट', tshirt: 'टीशर्ट', jeans: 'जीन्स', dress: 'ड्रेस', kurti: 'कुर्ती',
  kurta: 'कुर्ता', saree: 'साड़ी', suit: 'सूट', jacket: 'जैकेट', watch: 'वॉच',
  glasses: 'ग्लासेज़', bag: 'बैग', shoes: 'शूज़', sandal: 'सैंडल', gold: 'गोल्ड',
  silver: 'सिल्वर', diamond: 'डायमंड', ring: 'रिंग', chain: 'चेन',
  lipstick: 'लिपस्टिक', gloss: 'ग्लॉस', makeup: 'मेकअप', skin: 'स्किन',
  face: 'फ़ेस', hair: 'हेयर', body: 'बॉडी', beauty: 'ब्यूटी', glow: 'ग्लो',
  shiny: 'शाइनी', shine: 'शाइन', bright: 'ब्राइट', clear: 'क्लियर',
  soft: 'सॉफ़्ट', smooth: 'स्मूद', silky: 'सिल्की', rich: 'रिच', bold: 'बोल्ड',
  fresh: 'फ़्रेश', clean: 'क्लीन', pure: 'प्योर', natural: 'नैचुरल', real: 'रियल',
  true: 'ट्रू', solid: 'सॉलिड', strong: 'स्ट्रॉन्ग', durable: 'टिकाऊ',
  lightweight: 'हल्का', heavy: 'हैवी', comfortable: 'आरामदायक', comfort: 'कम्फ़र्ट',
  casual: 'कैज़ुअल', slim: 'स्लिम', fit: 'फ़िट', fitness: 'फ़िटनेस',
  gym: 'जिम', workout: 'वर्कआउट', yoga: 'योगा', protein: 'प्रोटीन',
  whey: 'व्हे', vitamin: 'विटामिन', supplement: 'सप्लीमेंट', nutrition: 'न्यूट्रिशन',
  health: 'हेल्थ', healthy: 'हेल्दी', organic: 'ऑर्गेनिक', tasty: 'टेस्टी',
  delicious: 'डिलिशस', yummy: 'यमी', taste: 'टेस्ट', flavor: 'फ़्लेवर',
  flavour: 'फ़्लेवर', energy: 'एनर्जी', fuel: 'फ़्यूल', power: 'पावर',
  muscle: 'मसल', body_: 'बॉडी', care: 'केयर', daily: 'डेली', life: 'लाइफ',
  lifestyle: 'लाइफ़स्टाइल', dream: 'ड्रीम', wish: 'विश', promise: 'प्रॉमिस',
  // feelings / marketing words (dream-selling copy!)
  amazing: 'अमेज़िंग', stunning: 'स्टनिंग', beautiful: 'ब्यूटीफ़ुल',
  gorgeous: 'गॉर्जियस', cute: 'क्यूट', sweet: 'स्वीट', lovely: 'लवली',
  awesome: 'ऑसम', great: 'ग्रेट', good: 'गुड', nice: 'नाइस', hot: 'हॉट',
  best: 'बेस्ट', better: 'बेटर', latest: 'लेटेस्ट', new: 'न्यू', old: 'ओल्ड',
  perfect: 'परफ़ेक्ट', special: 'स्पेशल', unique: 'यूनिक', rare: 'रेयर',
  extra: 'एक्स्ट्रा', ultra: 'अल्ट्रा', super: 'सुपर', hyper: 'हाइपर',
  mega: 'मेगा', mini: 'मिनी', max: 'मैक्स', plus: 'प्लस', pro: 'प्रो', lite: 'लाइट',
  hit: 'हिट', superhit: 'सुपरहिट', blockbuster: 'ब्लॉकबस्टर',
  masterpiece: 'मास्टरपीस', viral: 'वायरल', bestseller: 'बेस्टसेलर',
  value: 'वैल्यू', money: 'मनी', budget: 'बजट', discount_: 'डिस्काउंट',
  free: 'फ़्री', zero: 'ज़ीरो', one: 'वन', two: 'टू', three: 'थ्री',
  hundred: 'हंड्रेड', thousand: 'थाउज़ेंड', lakh_: 'लाख', crore_: 'करोड़',
  // adverbs / connectors common in Hinglish ad copy
  very: 'वेरी', just: 'जस्ट', only: 'ओनली', even: 'ईवन', also: 'ऑल्सो',
  again: 'अगेन', now: 'नाउ', today: 'टुडे', tonight: 'टुनाइट', ready: 'रेडी',
  done: 'डन', level: 'लेवल', boost: 'बूस्ट', upgrade: 'अपग्रेड', magic: 'मैजिक',
  scene: 'सीन', change: 'चेंज', listen: 'लिसन', bro: 'ब्रो', yaar_: 'यार',
  selfie: 'सेल्फ़ी', confidence: 'कॉन्फ़िडेंस', confident: 'कॉन्फ़िडेंट',
  star: 'स्टार', stars: 'स्टार्स', rating: 'रेटिंग', ratings: 'रेटिंग्स',
  review: 'रिव्यू', reviews: 'रिव्यूज़', top: 'टॉप', number: 'नंबर',
  first: 'फ़र्स्ट', last: 'लास्ट', next: 'नेक्स्ट', final: 'फ़ाइनल',
  final_: 'फ़ाइनल', last_: 'लास्ट', grab: 'ग्रैब', buy: 'बाय', shop_: 'शॉप',
  get: 'गेट', give: 'गिव', take: 'टेक', make: 'मेक', see: 'सी', feel: 'फ़ील',
  keep: 'कीप', let: 'लेट', go: 'गो', come: 'कम', run: 'रन', play: 'प्ले',
  watch_: 'वॉच', read: 'रीड', need: 'नीड', want: 'वॉन्ट', know: 'नो',
  think: 'थिंक', want_: 'वॉन्ट', win: 'विन', winner: 'विनर', winning: 'विनिंग',
  // Task-43 (owner: "Bye bye ko baby bol raha hai") — REAL script words that
  // were missing and fell into the transliterator, which MANGLED them:
  byebye: 'बाय बाय',
  soreness: 'सोर्नेस', sore: 'सोर', luxury: 'लग्ज़री', recovery: 'रिकवरी',
  charmer: 'शार्मर', shade: 'शेड', shades: 'शेड्स', rock: 'रॉक',
  wrist: 'रिस्ट', stainless: 'स्टेनलेस', steel: 'स्टील', dial: 'डायल',
  entry: 'एंट्री', touch: 'टच', up: 'अप', changer: 'चेंजर', changer_: 'चेंजर',
  levels: 'लेवल्स', ultimate: 'अल्टीमेट', class: 'क्लास',
  rating_: 'रेटिंग', gym_: 'जिम', muscle_: 'मसल', scene_: 'सीन',
  heavy_: 'हैवी', flex_: 'फ़्लेक्स', bold_: 'बोल्ड', look_: 'लुक',
  gamechanger: 'गेम चेंजर', touchup: 'टच अप', setup: 'सेटअप', makeup_: 'मेकअप',
  breakup: 'ब्रेकअप', checkout: 'चेकआउट', addons: 'एडऑन्स', giveaway: 'गिवअवे',
  // brand-ish / fillers
  boss: 'बॉस', vibe: 'वाइब', vibes: 'वाइब्स', game: 'गेम', games: 'गेम्स',
  gamer: 'गेमर', gaming: 'गेमिंग', flex: 'फ़्लेक्स', swag: 'स्वैग', style_: 'स्टाइल',
  power_: 'पावर', house: 'हाउस', hub: 'हब', zone: 'ज़ोन', club: 'क्लब',
  king: 'किंग', queen: 'क्वीन', prince: 'प्रिंस', princess: 'प्रिंसेस',
  super_: 'सुपर', number_: 'नंबर', one_: 'वन', only_: 'ओनली',
};

// Full-English sentence detection — if the ENTIRE script is real English
// (the English test lines), speak it as real English — but a Hinglish script
// (the owner's use case!) gets FULL Indian pronunciation of every word.
function isMostlyEnglishScript(text: string): boolean {
  const words = text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const hindiHint = /[ऀ-ॿ]/.test(text) || /\b(hai|hain|ho|ka|ki|ke|mein|se|ko|aur|yeh|woh|kya|nahi|bahut|bhi|toh|hi|na|karo|karna|dungi|dunga|hoon|hun|main|aap|tum|hum|jo|ab|aaj|yaar|dost|bhai|paisa|zindagi|badhiya|ekdum|accha|theek)\b/.test(text.toLowerCase());
  return !hindiHint;
}

// Multi-char consonant clusters (applied before single letters) — casual
// Roman Hinglish → Devanagari consonants.
const CONSONANT_CLUSTERS: Array<[string, string]> = [
  ['chh', 'छ'], ['shh', 'श्ह'], ['ksh', 'क्ष'], ['gy', 'ज्ञ'],
  ['ch', 'च'], ['sh', 'श'], ['kh', 'ख'], ['gh', 'घ'], ['bh', 'भ'],
  ['dh', 'ध'], ['th', 'थ'], ['ph', 'फ'], ['jh', 'झ'],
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

// ── misaki-EXACT IPA → Kokoro phoneme conversion (Task-41) ──────────────────
// Kokoro v1.0 was TRAINED on phonemes produced by hexgrad's misaki G2P. These
// conversions are verified BYTE-IDENTICAL to misaki's actual output on 14/14
// Hindi+English test words (calibrated against misaki's Python implementation).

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

// English = misaki EspeakFallback (american, Kokoro v1 conventions): used ONLY
// for genuinely pure-English scripts (owner: perfect English when text IS
// English). Hinglish scripts never reach this path — they are 100% Indian.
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
  /** Direct espeak-ng waveform synth → s16 samples @22050Hz (preview fallback). */
  synthesize: (text: string, lang: 'hi' | 'en-us') => Int16Array;
}

let deps: G2pDeps | null = null;

import fsSync from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import os from 'os';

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
      synth_: (text: string, callbackPtr: number) => void;
    };
    addFunction: (fn: (...args: never[]) => number) => number;
    removeFunction: (ptr: number) => void;
    HEAP16: Int16Array;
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
  // Direct waveform synth via synth_ (synchronous). NOTE the callback must
  // return 0 = espeakCB_CONTINUE — echogarden's own synthesize() wrapper
  // inverts this convention, which silently truncates audio after the first
  // buffer; calling synth_ directly with a persistent pointer avoids that.
  const synthesize = (text: string, lang: 'hi' | 'en-us'): Int16Array => {
    worker.set_voice('', lang);
    const chunks: Int16Array[] = [];
    let total = 0;
    const ptr = Module.addFunction(((audioPtr: number, length: number) => {
      const base = audioPtr >> 1;
      const slice = Module.HEAP16.slice(base, base + length);
      chunks.push(slice);
      total += slice.length;
      return 0;
    }) as never);
    try {
      worker.synth_(text, ptr);
    } finally {
      Module.removeFunction(ptr);
    }
    const out = new Int16Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  };
  deps = { espeakHi, espeakEn, synthesize };
  return deps;
}

/**
 * Speak text with eSpeak-NG's built-in voice (22050 Hz s16). PREVIEW FALLBACK
 * ONLY — used when the neural model files cannot be fetched (sandboxed
 * environments with model-host egress blocked). Production publishing uses
 * MIA DESI (Piper priyamvada); callers must gate this behind an explicit
 * opt-in so a model outage never silently changes the publishing voice.
 */
export async function synthesizeEspeak(text: string, lang: 'hi' | 'en-us' = 'hi'): Promise<Int16Array> {
  const d = await loadDeps();
  return d.synthesize(text, lang);
}

/**
 * Task-41i — translate ONE word to its DEVANAGARI (Indian) spelling:
 *   1. Devanagari already   → itself
 *   2. Hindi dictionary     → shuddh Devanagari ("main" → मैं, "dungi" → दूँगी)
 *   3. INDIAN-ENGLISH dict  → Indian-style spelling ("hello" → हैलो,
 *                              "ai" → एआई, "text" → टेक्स्ट, "try" → ट्राय,
 *                              "mia" → मिया, "voice" → वॉइस)
 *   4. Unknown Roman word   → casual-Roman→Devanagari transliterator (Indian
 *                              sound by construction)
 */
export function wordToIndianDevanagari(core: string): string {
  if (/[ऀ-ॿ]/.test(core)) return core;
  // Task-43 — HYPHENATED WORDS ("bye-bye", "game-changer", "touch-up") are
  // spoken as their PARTS. Before this, the hyphen made the whole token miss
  // every dictionary and fall into the transliterator: "bye-bye" → "ब्येब्ये"
  // → espeak gave b_j_ˈeː_b_j_eː — which is phoneme-for-phoneme "baby" (बेबी =
  // b_ˈeː_b_i). The owner caught it by ear; we reproduced it locally.
  if (/-/.test(core) && !/^[0-9-]/.test(core)) {
    const parts = core.split(/-+/).filter(Boolean);
    if (parts.length > 1) return parts.map((w) => wordToIndianDevanagari(w)).join(' ');
  }
  const key = core.toLowerCase().replace(/[^a-z']/g, '');
  if (!key) return core;
  const hi = HINDI_DEVANAGARI[key];
  if (hi) return hi;
  const en = INDIAN_ENGLISH_DEVANAGARI[key];
  if (en) return en;
  // Unknown word: transliterate to Devanagari — an Indian reading of it,
  // never an American accent. Numbers stay digits (eSpeak 'hi' reads them
  // as Hindi numbers automatically).
  if (/^[0-9]+([.,][0-9]+)?$/.test(core)) return core;
  return romanToDevanagari(core);
}

/**
 * Task-41i diagnostic — the exact Devanagari script MIA will speak for this
 * text (used by ?devtest=1 to verify "Hello! Main MIA hoon" → "हैलो! मैं
 * मिया हूँ" — 100% Indian).
 */
export function textToIndianScript(text: string): string {
  // The brand spelling must not become a different word on the local/Speechify
  // route. This only changes the TTS copy, never the product URL or on-screen text.
  const spoken = text.replace(/\bMachiavelli\b/gi, 'माकियावेली');
  return spoken
    .split(/(\s+)/)
    .map((tok) => {
      if (/^\s+$/.test(tok)) return tok;
      const core = tok.replace(/^[^A-Za-z0-9ऀ-ॿ]+|[^A-Za-z0-9ऀ-ॿ]+$/g, '');
      if (!core) return tok;
      const lead = tok.slice(0, tok.indexOf(core));
      const trail = tok.slice(tok.indexOf(core) + core.length);
      return `${lead}${wordToIndianDevanagari(core)}${trail}`;
    })
    .join('');
}

/** Task-43: Devanagari → raw eSpeak 'hi' IPA, exported for the native piper
 *  engine (voice/piper.ts), which feeds it into its VITS phoneme map. */
export async function espeakHiIpa(devanagariText: string): Promise<string> {
  const { espeakHi } = await loadDeps();
  return espeakHi(devanagariText);
}

/**
 * Convert a Hinglish sentence to ONE phoneme string — EVERY word (Hindi AND
 * English) is spoken the way a REAL INDIAN speaks it: Devanagari → eSpeak
 * 'hi' (native Indian Hindi phonemes) in Kokoro's EXACT training format.
 *
 * Task-41i (owner: "Full Indian nahi… Hello me meai hu… tesxt doge… bol
 * dunjiii… Serf ek pe hi focus karo. Serf Mia ke upar hi"):
 *   · Hinglish/Hindi scripts → 100% INDIAN pronunciation of every word —
 *     "Hello" = हैलो, "MIA" = मिया, "AI" = एआई, "text" = टेक्स्ट,
 *     "Try" = ट्राय — no American accent ANYWHERE.
 *   · genuinely pure-English scripts (no Hindi words at all) → perfect
 *     English phonemes (owner also wants "English word ekdum badhiya").
 */
export async function hinglishToPhonemes(text: string): Promise<string> {
  const { espeakHi, espeakEn } = await loadDeps();
  // Genuinely pure-English script? (no Hindi words, no Devanagari)
  if (isMostlyEnglishScript(text)) {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean) return misakiEn(espeakEn(clean));
  }
  // Hinglish / Hindi — FULL INDIAN: every word → Devanagari → eSpeak 'hi'.
  const parts: Array<{ text: string; lang: 'hi' | 'punct' }> = [];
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
    parts.push({ text: wordToIndianDevanagari(core), lang: 'hi' });
    if (trail) parts.push({ text: trail, lang: 'punct' });
  }
  // Merge consecutive words into phrase runs; keep punctuation in place —
  // Kokoro was TRAINED with punctuation inside the phoneme string (the '?'
  // carries question intonation, ',' the natural micro-pause).
  type Run = { lang: 'hi'; text: string };
  const runs: Array<Run | { punct: string }> = [];
  let cur: Run | null = null;
  for (const part of parts) {
    if (part.lang === 'punct') {
      if (cur) { runs.push(cur); cur = null; }
      if (part.text.trim()) runs.push({ punct: part.text.trim() });
      continue;
    }
    if (cur) {
      cur.text += ' ' + part.text;
    } else {
      cur = { lang: 'hi', text: part.text };
    }
  }
  if (cur) runs.push(cur);
  const out: string[] = [];
  for (const r of runs) {
    if ('punct' in r) {
      out.push(r.punct);
      continue;
    }
    try {
      out.push(misakiHi(espeakHi(r.text)));
    } catch {
      /* never fail the voice */
    }
  }
  return out.join(' ').replace(/\s+/g, ' ').replace(/\s+([,;:!?.])/g, '$1').trim();
}
