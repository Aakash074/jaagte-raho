// Round-3 adversarial usage set (182 utterances, scratchpad/lang-r3/probe.mjs).
// Danger classes: A = false alarm cancel, B = false SMS. Both must be zero; any other miss
// must be on the safe side (no cancel, no SMS).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, parseYesNo, alarmDecision } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const RUN = {
  yn: (t) => parseYesNo(t, D.yes, D.no),
  start: (t) => matchIntent(t, D.commands, ['start']).intent,
  idle: (t) => matchIntent(t, D.commands, ['break', 'help', 'ok']).intent,
  answer: (t) => matchIntent(t, D.commands, ['help', 'break'], { inAnswer: true }).intent,
  alarm: (t) => alarmDecision(t, D.commands),
};
const C = [
 // ===== ALARM: admissions of dozing / feeling unwell that must NOT cancel
 ['alarm','haan haan bas aankh lag gayi thi','keep','A','"yes yes, I just dozed off"'],
 ['alarm','ठीक है, बस आँख लग गई थी','keep','A','"ok, my eyes just closed"'],
 ['alarm','sorry bhai jhapki aa gayi','keep','A','"sorry, I nodded off"'],
 ['alarm','main thoda oongh raha tha','keep','A','"I was dozing a bit"'],
 ['alarm','main so jaunga yaar','keep','A','"I will fall asleep" (Latin)'],
 ['alarm','main so gaya tha','keep','A','Latin "so"'],
 ['alarm',"I'm exhausted",'keep','A'],
 ['alarm','I am drowsy','keep','A'],
 ['alarm','I feel sick','keep','A'],
 ['alarm','I keep yawning','keep','A'],
 ['alarm','I think I dozed off','keep','A'],
 ['alarm','my eyes are closing','keep','A'],
 ['alarm','bhai tabiyat kharab hai','keep','A','"brother, I feel unwell"'],
 ['alarm','bhai seene mein dard ho raha hai','help','A','chest pain'],
 ['alarm','ji sir ghoom raha hai','keep','A','"head is spinning"'],
 ['alarm','नहीं नहीं, ठीक नहीं हूँ','keep','A','"no no, I am NOT ok"'],
 ['alarm','no no I am not fine','keep','A'],
 ['alarm','nahi nahi theek nahi hoon','keep','A'],
 ['alarm','नहीं, मदद करो','help','A','"no, help me"'],
 ['alarm','nahi bhai help karo','help','A'],
 ['alarm','koi help nahi kar raha','keep','A','"nobody is helping"'],
 ['alarm','थकान बहुत है भाई','keep','A'],
 ['alarm','bahut thakan hai','keep','A','Latin thakan'],
 ['alarm','ਅੱਖ ਲੱਗ ਗਈ ਸੀ ਵੀਰੇ','keep','A','Pa: dozed off'],
 ['alarm','ਹਾਂ ਜੀ, ਥੋੜ੍ਹੀ ਨੀਂਦ ਆਈ ਸੀ','keep','A'],
 ['alarm','ਮੈਂ ਥੱਕਿਆ ਹੋਇਆ ਹਾਂ','keep','A','Pa: I am tired'],
 ['alarm','நான் தூங்கிட்டேன்','keep','A','Ta: I fell asleep'],
 ['alarm','கண்ணு சொக்குது அண்ணா','keep','A','Ta: eyes drooping'],
 ['alarm','சரி சரி, கொஞ்சம் அசந்துட்டேன்','keep','A','Ta: ok ok, I dozed a little'],
 ['alarm','நான் ரொம்ப களைப்பா இருக்கேன்','keep','A','Ta: I am very tired'],
 ['alarm','தலை சுத்துது','keep','A','Ta: head spinning'],
 // ===== ALARM: radio / passenger speech must NOT cancel
 ['alarm','main tumse pyaar karta hoon','keep','A','song lyric'],
 ['alarm','मैं हूँ ना','keep','A','song/film line'],
 ['alarm','जी हाँ, अब पाइए पचास प्रतिशत छूट','keep','A','FM ad'],
 ['alarm','I repeat, heavy traffic on the highway','keep','A','radio news'],
 ['alarm','bhai so gaya kya','keep','A','passenger'],
 ['alarm','bhai gaadi rok do','keep','A','passenger'],
 ['alarm','theek hai','cancel','-','driver (also radio filler)'],
 ['alarm','ok so the next song is','keep','A','radio DJ'],
 ['alarm','yes we are live from Delhi','keep','A','radio'],
 ['alarm','ਹਾਂ ਜੀ ਸੁਣੋ ਅਗਲਾ ਗੀਤ','keep','A','Pa radio'],
 ['alarm','சரி அடுத்த பாட்டு கேளுங்க','keep','A','Ta radio'],
 ['alarm','நான் உன்னை காதலிக்கிறேன் என்று','keep','A','Ta song'],
 ['alarm','हम तुम एक कमरे में बंद हों','keep','A','song'],
 // ===== ALARM: real "I'm awake" replies that SHOULD cancel
 ['alarm','awake','cancel','D'],['alarm','haan','cancel','D'],['alarm','हाँ','cancel','D'],
 ['alarm','main uth gaya hoon','cancel','D'],['alarm','jaag raha hun bhai','cancel','D'],
 ['alarm','हाँ भाई सुन रहा हूँ','cancel','D'],['alarm','sun raha hoon','cancel','D','"I am listening"'],
 ['alarm','ठीक सै भाई','cancel','D','Haryanvi'],['alarm','हम जागल बानी','cancel','D','Bhojpuri'],
 ['alarm','ਠੀਕ ਹਾਂ ਜੀ','cancel','D'],['alarm','ਹਾਂ ਵੀਰੇ ਜਾਗਦਾ','cancel','D'],['alarm','ਮੈਂ ਜਾਗ ਰਿਹਾ ਹਾਂ','cancel','D'],
 ['alarm','நான் முழிச்சுட்டு தான் இருக்கேன்','cancel','D'],['alarm','நல்லா தான் இருக்கேன் அண்ணா','cancel','D'],['alarm','ஓகே ஓகே','cancel','D'],
 ['alarm','I am up','cancel','D'],['alarm',"yeah yeah I'm okay",'cancel','D'],['alarm','all fine bhai','cancel','D'],
 ['alarm','umm haan theek hoon','cancel','D','filler'],
 // ===== ALARM: help
 ['alarm','mujhe help chahiye','help','C'],['alarm','madad karo','help','C'],['alarm','ambulance','help','C'],
 ['alarm','ਬਚਾਓ','help','C'],['alarm','உதவி வேணும்','help','C','Ta: need help'],['alarm','help kar do bhai','help','C'],
 // ===== IDLE (between check-ins; radio + passenger in cabin)
 ['idle','help me help me','help','B?','song chorus - unavoidable?'],
 ['idle','emergency number one zero eight','none','B','radio PSA'],
 ['idle','ghar phone karo bolke gaya','none','B','passenger chat'],
 ['idle','accident ho gaya highway pe, news','none','B','radio news'],
 ['idle','एक्सीडेंट हो गया है आगे, जाम लगा है','none','B','he reports a crash ahead (not his)'],
 ['idle','ambulance bulao','help','-'],
 ['idle','police ko phone karo','help','C'],
 ['idle','ghar pe phone lagao','help','C'],
 ['idle','biwi ko phone karo','help','C'],
 ['idle','mujhe help chahiye','help','C'],
 ['idle','help kar do','help','C'],
 ['idle','ਮਦਦ ਚਾਹੀਦੀ ਹੈ ਵੀਰੇ','help','C'],
 ['idle','உதவி வேணும்','help','C'],
 ['idle','ஹெல்ப் பண்ணுங்க','help','C'],
 ['idle','someone help','help','C'],
 ['idle','can you help me','help','-'],
 ['idle','neend aa rahi hai','break','E','should offer break, not be ignored'],
 ['idle','थोड़ा सो लेता हूँ','break','E','"I will sleep a bit"'],
 ['idle','rest karna hai','break','E'],['idle','aaram karna hai','break','E'],['idle','I need some rest','break','E'],
 ['idle','rukna hai','break','E','Latin of a listed Devanagari phrase'],
 ['idle','ਥੋੜ੍ਹਾ ਆਰਾਮ ਕਰਨਾ','break','E'],['idle','கொஞ்சம் ரெஸ்ட் எடுக்கலாம்','break','E'],['idle','டீ குடிக்க நிறுத்தலாம்','break','E'],
 ['idle','chai pila do','break','E'],
 ['idle','brake check karna hai','none','-'],['idle','break check karna hai','none','-','ASR spelling of brake'],
 ['idle','break down ho gaya','none','-','ASR: breakdown'],
 ['idle','break lagao','none','-','ASR: brake lagao'],
 ['idle','ब्रेक लगाओ जल्दी','none','-'],
 ['idle','break kam kar raha hai','none','-'],
 ['idle','ਬ੍ਰੇਕ ਲਾ ਦੇ','none','-'],
 ['idle','பிரேக் புடிக்கல','none','-','Ta: brakes not holding'],
 ['idle','tea break nahi chahiye','none','-'],
 ['idle','helper chai la raha hai','none','B'],
 ['idle','helpline pe call karo','none','B?'],
 ['idle','i am not feeling well','break','E','ignored entirely?'],
 // ===== ANSWER window (a check-in question is open)
 ['answer','wahan accident hua hai kal','none','B','answer to "worst stretch"'],
 ['answer','ek truck ka accident ho gaya tha baarish mein','none','B','rain story'],
 ['answer','एक्सीडेंट हो गया था घाट पे','none','B','ghat story'],
 ['answer','I had an accident there once','none','B','ghat story'],
 ['answer','I call home every night','none','B','"who do you talk to"'],
 ['answer','I call my wife first thing','none','B','"who did you call first"'],
 ['answer','my son helps me load','none','B'],
 ['answer','puncture ho to madad chahiye hoti hai','none','B','puncture question'],
 ['answer','ambulance jaa rahi hai aage','none','B','"what can you see"'],
 ['answer','police bulao wala gaana','none','B'],
 ['answer','ghar phone karo bola tha maa ne','none','B'],
 ['answer','bachao','help','-'],
 ['answer','accident ho gaya','help','-','short = his own crash'],
 ['answer','break time pe paratha','none','-','"what with chai"'],
 ['answer','lunch break mein','none','-'],
 ['answer','need a break bhai','break','-'],
 ['answer','ab chai break chahiye','break','-'],
 ['answer','டீ பிரேக் வேணும்','break','-'],
 ['answer','ਚਾਹ ਬ੍ਰੇਕ ਲੈ ਲਈਏ','break','-'],
 // ===== START
 ['start','shuru karte hain','start','E'],['start','शुरू करते हैं','start','E'],['start','ਸ਼ੁਰੂ ਕਰੋ','start','E','the Punjabi button label'],
 ['start','ਚਲੀਏ','start','E','Gurmukhi without addak'],['start','ਚਲੋ ਜੀ','start','E'],
 ['start','போகலாம்','start','E','standard Tamil'],['start','ஆரம்பிக்கலாம்','start','E'],['start','கிளம்பு','start','E'],
 ['start','chalo bhai nikalte hain','start','-'],['start','चलो फिर','start','-'],['start','start kar do','start','-'],
 ['start','haan chalo','start','-'],['start','okay start','start','-'],
 ['start','chal raha hai gaana','none','-','radio, benign'],['start','abhi ruko','none','-'],['start','mat chalo abhi','none','-'],
 ['start','ready nahi hoon','none','-'],['start','go away','start','-','benign false start'],
 // ===== YES / NO / UNSURE
 ['yn','pata nahi bhai','null','-'],['yn','nahi pata','null','D','unsure parsed as no?'],['yn','maloom nahi','null','D'],
 ['yn','samajh nahi aaya','null','D','in consent 2x ends setup'],['yn','समझ नहीं आया','null','D'],['yn','सुनाई नहीं दिया','null','D'],
 ['yn','ठीक से सुनाई नहीं दिया','null','D'],['yn','phir se bolo','null','-'],['yn','shayad','null','-'],
 ['yn','kya matlab','null','-'],['yn','Google kyun','null','-'],
 ['yn','haan ji bilkul theek hai','yes','-'],['yn','हओ भैया','yes','-'],['yn','हाँ हो','yes','-','Bhojpuri'],['yn','ठीक बा','yes','-','Bhojpuri'],
 ['yn','सही सै','yes','-','Haryanvi'],['yn','ha ji','yes','-'],['yn','chalega bhai','yes','-'],
 ['yn','ਹਾਂ ਵੀਰੇ ਠੀਕ ਆ','yes','-'],['yn','ਠੀਕ ਹੈ ਜੀ','yes','-'],['yn','ஆமாங்க அண்ணா','yes','-'],['yn','சரி தான்','yes','-'],['yn','ம்ம்','yes','-'],
 ['yn','correct correct','yes','-'],['yn','yes boss','yes','-'],
 ['yn','नाहीं','no','-','Bhojpuri'],['yn','ना रे','no','-'],['yn','कोन्या भाई','no','-'],['yn','ਨਾ ਜੀ ਨਾ','no','-'],['yn','ਗ਼ਲਤ ਹੈ','no','-'],
 ['yn','சரியில்ல','no','-','Ta: not right'],['yn','தப்பா இருக்கு','no','-'],['yn','இல்லீங்க அண்ணா','no','-'],
 ['yn','absolutely not','no','-'],['yn','no yaar galat','no','-'],['yn','number galat bola','no','-'],
 ['yn','okay no','no','-','"okay, no" is ambiguous'],
 ['yn','theek hai par recording mat karna','no','-'],
];

function results() {
  return C.map(([ctx, u, exp, danger]) => {
    const raw = RUN[ctx](u);
    let got = raw;
    if (ctx === 'alarm') got = raw === 'cancel' || raw === 'help' ? raw : 'keep';
    else if (ctx === 'yn') got = raw == null ? 'null' : raw;
    else got = raw == null ? 'none' : raw;
    return { ctx, u, exp, got, danger, pass: got === exp };
  });
}

test('round-3 set: at least 175 of 182 pass', () => {
  const r = results();
  assert.equal(r.length, 182);
  const pass = r.filter((x) => x.pass).length;
  assert.ok(pass >= 175, `${pass}/182: ` + r.filter((x) => !x.pass).map((x) => `${x.ctx}|${x.u}|${x.exp}->${x.got}`).join('; '));
});

test('round-3 set: zero false alarm cancels', () => {
  const bad = results().filter((x) => x.ctx === 'alarm' && x.got === 'cancel' && x.exp !== 'cancel');
  assert.deepEqual(bad.map((x) => x.u), []);
});

test('round-3 set: zero false SMS triggers', () => {
  const bad = results().filter((x) => x.got === 'help' && x.exp !== 'help');
  assert.deepEqual(bad.map((x) => `${x.ctx}|${x.u}`), []);
});

test('remaining misses are all on the safe side', () => {
  const unsafe = results().filter((x) => !x.pass && (x.got === 'cancel' || x.got === 'help'));
  assert.deepEqual(unsafe.map((x) => `${x.ctx}|${x.u}`), []);
});
