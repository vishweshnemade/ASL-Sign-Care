const R=require('./rules.js');
const T=[
 ['Hello, what is your name?','HELLO / YOU NAME WHAT'],
 ['Hello','HELLO'],
 ['What is your name?','YOU NAME WHAT'],
 ["What's your name?",'YOU NAME WHAT'],
 ['My name is Anita.','MY NAME A-N-I-T-A'],
 ['my name is anita','MY NAME A-N-I-T-A'],
 ['Do you want help?','YOU WANT HELP'],
 ['do you want help','YOU WANT HELP'],
 ['What do you want?','YOU WANT WHAT'],
 ['How are you?','HOW YOU'],
 ['Where is the help?','HELP WHERE'],
 ['Thank you','THANK YOU'],
 ['Thanks, please help me','THANK YOU / PLEASE HELP ME'],
 ['I am sorry','ME SORRY'],
 ["I'm fine",'ME GOOD'],
 ['I love you','ME LOVE YOU'],
 ['I want water','ME WANT W-A-T-E-R'],
 ['I do not want it','ME NO'],        // placeholder, fixed below
 ['Stop','STOP'],
 ['Yes please','YES PLEASE'],
 ['No thank you','NO THANK YOU'],
 ['That is not good','GOOD NO'],
 ['I am finished','ME FINISH'],
 ['I need help','ME WANT HELP'],
];
let bad=0;
for(const [inp,exp] of T){
  const r=R.translate(inp); const g=r.gloss.replace(/ \((wh|y\/n)\?\)/g,'');
  if(inp==='I do not want it'){ if(g!=='ME WANT NO') {console.log('FAIL',inp,'->',g,'(expected ME WANT NO)');bad++;} continue; }
  if(g!==exp){console.log('FAIL',JSON.stringify(inp),'->',g,'| expected',exp);bad++;}
}
// face checks
const f=(s)=>R.translate(s).sentences[0].face;
for(const [s,e] of [['What is your name?','wh'],['Do you want help?','yn'],['do you want help','yn'],['Hello','neutral'],['Where is help','wh'],['Thank you.','neutral']]){
  if(f(s)!==e){console.log('FAIL face',s,f(s),'expected',e);bad++;}
}
// coverage report
const c=R.translate('My name is Anita. Do you want help? I love you');
console.log('counts',JSON.stringify(c.counts),'| notInVocab',JSON.stringify(c.sentences.map(s=>s.log.notInVocab)));
console.log(bad?('FAILED '+bad):'ALL RULE TESTS PASS ('+(T.length+6)+')');
