// Usage cases from the round-2 language review (204 utterances, scratchpad/lang-r2/probe.mjs),
// plus the extra yes/no and radio cases it listed. The alarm decision is the shared
// alarmDecision() that app.js uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, parseYesNo, alarmDecision } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const yn = (t) => parseYesNo(t, D.yes, D.no);
const start = (t) => matchIntent(t, D.commands, ['start']).intent;
const idle = (t) => matchIntent(t, D.commands, ['break', 'help', 'ok']).intent;
const answer = (t) => matchIntent(t, D.commands, ['help', 'break'], { inAnswer: true }).intent;
const alarm = (t) => { const d = alarmDecision(t, D.commands); return d === 'not-ok' ? null : d; };
const RUN = { yn, start, idle, answer, alarm };

// [context, utterance, expected, note]
const C = [
  // ---------- yes / no (setup confirm + consent)
  ['yn','yes','yes'],['yn','Yes.','yes'],['yn','yeah bhai','yes'],['yn','ya','yes','Indian English "ya"'],['yn','yaa correct','yes'],
  ['yn','ok','yes'],['yn','OK sir','yes'],['yn','okay okay','yes'],['yn','sure','yes'],['yn','absolutely','yes'],
  ['yn','that is correct','yes'],['yn','correct hai','yes'],['yn','right right','yes'],['yn','yes it is','yes'],
  ['yn','it is fine','yes'],['yn','fine','yes'],['yn','go ahead','yes'],
  ['yn',"it's correct no?",'yes','Indian-English tag "no"'],['yn','correct na','yes'],['yn','no problem','yes'],
  ['yn',"no no it's fine",'yes'],['yn','no no correct','yes','"no no, correct"'],['yn','haan ji','yes'],['yn','हाँ जी','yes'],
  ['yn','हां बिल्कुल','yes'],['yn','ठीक है','yes'],['yn','हाँ सही है','yes'],['yn','हाँ भाई','yes'],['yn','हम्म','yes'],
  ['yn','अच्छा ठीक है','yes'],['yn','umm yes','yes','filler'],['yn','uh haan','yes','filler'],['yn','अं हाँ','yes','filler'],
  ['yn','matlab haan','yes','filler'],['yn','arey haan haan','yes'],['yn','हाँ ना, बोला ना','yes'],
  ['yn','ਹਾਂ ਜੀ','yes'],['yn','ਆਹੋ ਜੀ','yes'],['yn','ਬਿਲਕੁਲ','yes'],['yn','ਠੀਕ ਆ','yes'],['yn','ਸਹੀ ਆ','yes'],['yn','aaho','yes','Punjabi Latin'],
  ['yn','ஆமா அண்ணா','yes'],['yn','சரிதான்','yes'],['yn','கரெக்ட்','yes'],['yn','ok ok','yes'],['yn','aama','yes','Tamil Latin'],['yn','sari','yes','Tamil Latin'],
  ['yn','இல்ல இல்ல சரி தான்','yes','"no no, it is right"'],
  ['yn','no','no'],['yn','no no','no'],['yn','nope','no'],['yn','not correct','no'],['yn',"that's wrong",'no'],
  ['yn','galat hai','no'],['yn','नहीं भाई गलत है','no'],['yn','ना जी','no'],['yn','ਨਹੀਂ ਜੀ','no'],['yn','ਨਹੀਂ ਗਲਤ ਆ','no'],
  ['yn','இல்லை','no'],['yn','தப்பு அண்ணா','no'],['yn','illa','no','Tamil Latin'],['yn','vendam','no','Tamil Latin'],
  ['yn','no change it','no'],['yn','number wrong hai','no'],
  ['yn','जी?',null,'"pardon?"'],['yn','kya?',null],['yn','one minute',null],['yn',"I don't know",null],['yn','acha',null],
  // ---------- start
  ['start','start','start'],['start','Start.','start'],['start','start karo','start'],['start',"let's go",'start'],['start','lets go bhai','start'],
  ['start','go','start'],['start','ok start','start'],['start','start the trip','start'],['start','I am ready','start'],['start','ready','start'],
  ['start','chalo','start'],['start','चलो भाई','start'],['start','चलते हैं','start'],['start','शुरू करो','start'],
  ['start','ਚੱਲੋ ਵੀਰੇ','start'],['start','ਚੱਲੀਏ','start'],['start','போலாம்','start'],['start','கிளம்பலாம் அண்ணா','start'],['start','start pannunga','start'],
  ['start',"don't start",null],['start','not now',null],['start','abhi nahi chalo',null],['start','gaadi start nahi ho rahi',null],['start','ruko',null],
  // ---------- idle commands (between check-ins; radio/passenger also land here)
  ['idle','tea break','break'],['idle','take a break','break'],['idle','I need a break','break'],['idle',"let's have tea",'break'],
  ['idle','I want to stop for tea','break'],['idle','chai peete hain','break'],['idle','chai pi lete hain','break'],['idle','थोड़ा रुकते हैं','break'],
  ['idle','चाय पीनी है','break'],['idle','break lena hai','break'],['idle','ਚਾਹ ਪੀਣੀ ਆ','break'],['idle','டீ குடிக்கலாம்','break'],['idle','டீ பிரேக்','break'],
  ['idle','break',null,'bare break = brake risk'],['idle','brake',null],['idle','brake fail ho gaya','help','round 5: a brake failure asks to message the contact (confirmed by voice first)'],['idle','brakes are hot',null],['idle','ब्रेक मारो',null],
  ['idle','no break',null],["idle","don't need a break",null],
  ['idle','help','help'],['idle','help me','help'],['idle','I need help','help'],['idle','emergency','help'],['idle','accident ho gaya','help'],
  ['idle','call my wife','help'],['idle','call home','help'],['idle','ambulance bulao','help'],['idle','मदद चाहिए','help'],['idle','बचाओ','help'],
  ['idle','ਮਦਦ ਕਰੋ','help'],['idle','உதவி பண்ணுங்க','help'],['idle','காப்பாத்துங்க','help'],
  ["idle","I don't need help",null,'negated help'],['idle','help nahi chahiye',null,'negated help'],['idle','मदद नहीं चाहिए',null,'negated help'],
  ['idle','my helper is sleeping',null],['idle','हेल्पर सो रहा है',null],['idle','helpline number kya hai',null],
  ["idle","I'm fine",'ok'],['idle','I am fine bhai','ok'],["idle","I'm good",'ok'],["idle","I'm awake",'ok'],['idle','मैं ठीक हूँ','ok'],
  ['idle','ठीक हूं भाई','ok'],['idle','ਮੈਂ ਠੀਕ ਹਾਂ','ok'],['idle','நான் நல்லா இருக்கேன்','ok'],
  ["idle","I'm not fine",'break','finale audit P0-2: "not fine" is not-ok, like "not feeling well" (break is confirmed first)'],['idle','I am not okay','break','finale audit P0-2'],['idle','haan',null,'passenger "haan"'],['idle','हाँ हाँ',null,'passenger'],
  ['idle','theek hai',null,'radio/passenger chatter, by design'],
  // ---------- check-in answer window (only help/break can fire)
  ['answer','my helper is with me',null],['answer','helper ke saath',null],['answer','हेल्पर ने सिखाया',null],['answer','ஹெல்பர் கூட இருக்கார்',null],
  ['answer','ਹੈਲਪਰ ਨਾਲ ਹੈ',null],['answer','help karta hai mera bhai',null],
  ['answer','help mangi',null,'tyre-puncture answer: "asked for help"'],['answer','madad li',null,'tyre-puncture answer'],
  ['answer','mechanic ki help',null,'tyre answer'],['answer','bachao bachao gaana',null,'song answer'],
  ['answer','accident','help','finale bug-bash 2 P0-1: a bare "accident" asks "message your contact?" (spoken yes first); stories with tha / dekha stay answers'],['answer','accident hua tha ghat pe',null],
  ['answer','help','help'],['answer','help me','help'],['answer','मदद करो','help'],['answer','emergency hai','help'],
  ['answer','chai break pe dal roti khayi',null],['answer','tea time pe parle g',null,'answer to "what with your chai"'],
  ['answer','chai peete hain wahan',null,'answer to amberDhaba; pauses 20 min while still driving'],['answer','चाय पीते हैं और समोसा',null],
  ['answer','tea break','break'],['answer','I need a break','break'],
  // ---------- alarm (cancel / help / null)
  ['alarm',"I'm fine",'cancel'],['alarm',"I'm awake",'cancel'],['alarm','okay okay','cancel'],['alarm','ok','cancel'],['alarm','fine','cancel'],
  ['alarm',"yes I'm here",'cancel'],["alarm","I'm here",'cancel'],['alarm','yes yes','cancel'],['alarm','haan bhai jaag raha hoon','cancel'],
  ['alarm','ठीक है','cancel'],['alarm','हाँ ठीक है','cancel'],['alarm','हाँ हाँ','cancel','2 words'],['alarm','जाग रहा हूँ','cancel'],
  ['alarm','jag gaya','cancel'],['alarm','उठ गया','cancel'],['alarm','ਠੀਕ ਆ','cancel'],['alarm','ਜਾਗਦਾ ਹਾਂ','cancel'],['alarm','சரி','cancel'],
  ['alarm','முழிச்சிருக்கேன்','cancel'],['alarm','நான் இருக்கேன்','cancel'],
  ['alarm','no no I am fine','cancel'],['alarm','नहीं नहीं मैं ठीक हूँ','cancel','"no no, I am fine"'],['alarm','सो नहीं रहा हूँ','cancel','"I am not sleeping"'],
  ["alarm","I'm not sleeping",'cancel'],["alarm","I'm fine, don't worry",'cancel'],['alarm','நான் தூங்கல','cancel'],
  ["alarm","I'm not fine",null],['alarm','not okay',null],['alarm','ठीक नहीं हूँ',null],
  ['alarm','नींद आ रही है',null,'"I am sleepy" must not cancel'],['alarm','bahut neend aa rahi hai',null],["alarm","I am very sleepy",null],
  ['alarm','aaj ka mausam saaf rahega',null,'radio'],['alarm','थोड़ा सा चक्कर आ रहा',null],
  ['alarm','help me please','help'],['alarm','help nahi chahiye',null,'round 3: only a whole-reply "I am awake" cancels; this keeps the alarm (safe side)'],
];

const EXTRA = [
  ['yn', 'not okay', 'no'], ['yn', "isn't correct", 'no'], ['yn', 'haan nahi', 'no'], ['yn', 'haan haan nahi', 'no'],
  ['yn', 'correct not', 'no'], ["yn", "that's not right", 'no'], ['yn', 'sahi nahi hai', 'no'], ['yn', 'ठीक नहीं है', 'no'],
  ['yn', 'na na theek hai', 'yes'], ['yn', 'nahi nahi sahi hai', 'yes'], ['yn', 'ਨਹੀਂ ਨਹੀਂ ਠੀਕ ਆ', 'yes'], ['yn', 'it is ok no', 'yes'],
  ['yn', 'correct no?', 'yes'], ['yn', 'I agree', 'yes'], ['yn', 'alright', 'yes'], ['yn', 'ya ya', 'yes'],
  ['idle', 'help line number pe call karein', null], ['idle', 'koi bachao', 'help'], // round 5: 'koi' is help filler ('someone save me'); the SMS is still confirmed first
];

test('round-2 usage cases: every utterance gets the expected intent', () => {
  const all = [...C, ...EXTRA];
  const fails = all.filter(([ctx, u, exp]) => RUN[ctx](u) !== exp).map(([ctx, u, exp]) => `${ctx} | ${u} | want ${exp} got ${RUN[ctx](u)}`);
  assert.deepEqual(fails, []);
  assert.ok(all.length >= 220, String(all.length));
});

test('sleepy, tired or dizzy replies never cancel the alarm', () => {
  for (const t of ['नींद आ रही है', 'bahut neend aa rahi hai', 'I am very sleepy', 'थोड़ा सा चक्कर आ रहा', 'I am so tired yaar', 'ਨੀਂਦ ਆ ਰਹੀ ਹੈ', 'தூக்கமா இருக்கு']) {
    assert.equal(alarmDecision(t, D.commands), 'not-ok', t);
  }
  // ... but "I am not sleeping" does
  for (const t of ['नींद नहीं आ रही', 'सो नहीं रहा हूँ', "I'm not sleeping", 'நான் தூங்கல']) assert.equal(alarmDecision(t, D.commands), 'cancel', t);
});
