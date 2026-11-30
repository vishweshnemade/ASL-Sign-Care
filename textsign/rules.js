/* SignBridge: text -> sign sequence rules.   Works in the browser (window.SignRules) and in Node (module.exports).
 *
 * Input : an English sentence typed or spoken.
 * Output: for every sentence a list of items the avatar plays, in ASL order, plus a log of every decision.
 *         item = { kind:'sign', gloss:'NAME', from:'name' }   or   { kind:'spell', text:'ANITA', from:'anita', why:'...' }
 *
 * The rules are plain tables + a fixed pipeline, so every output can be explained:
 *   1 normalise (lowercase, contractions, punctuation)   2 split into sentences
 *   3 name introductions ("my name is X")                4 multi-word phrases ("thank you")
 *   5 word -> sign lookup (exact table, then synonyms)   6 drop words ASL does not sign (is, are, the ...)
 *   7 negation   8 ASL word order (question words last)  9 unknown words -> fingerspelling
 *  10 face: wh-question / yes-no question
 */
(function (root) {
  'use strict';

  /* the 19 words of the sign-to-text vocabulary. Only these (plus ME, see below) are real signs. */
  var VOCAB = ['HELLO', 'MY', 'YES', 'NO', 'HELP', 'PLEASE', 'THANK YOU', 'WHAT', 'HOW', 'GOOD', 'BEAUTIFUL', 'STOP',
    'SORRY', 'NAME', 'WHERE', 'YOU', 'LOVE', 'WANT', 'FINISH'];
  /* signs the sentences need that are NOT in the trained vocabulary yet. They are reported, never hidden. */
  var EXTRA = ['ME'];

  /* English word or phrase -> sign. exact = same meaning, approx = nearest sign in the vocabulary (reported). */
  var EXACT = {
    'hello': 'HELLO', 'hi': 'HELLO', 'hey': 'HELLO',
    'yes': 'YES', 'yeah': 'YES', 'yep': 'YES', 'ok': 'YES', 'okay': 'YES',
    'no': 'NO', 'nope': 'NO',
    'help': 'HELP', 'please': 'PLEASE',
    'thank you': 'THANK YOU', 'thanks': 'THANK YOU', 'thankyou': 'THANK YOU',
    'what': 'WHAT', 'how': 'HOW', 'where': 'WHERE', 'name': 'NAME',
    'good': 'GOOD', 'beautiful': 'BEAUTIFUL', 'stop': 'STOP', 'sorry': 'SORRY', 'love': 'LOVE',
    'want': 'WANT', 'finish': 'FINISH', 'finished': 'FINISH', 'done': 'FINISH',
    'you': 'YOU', 'my': 'MY', 'i': 'ME', 'me': 'ME'
  };
  var APPROX = {   // word -> [sign, why]
    'your': ['YOU', 'YOUR is a different sign; YOU + the noun is understood'],
    'yours': ['YOU', 'YOURS is a different sign; YOU is understood'],
    'mine': ['MY', 'MINE is a different sign; MY is understood'],
    'fine': ['GOOD', 'FINE has its own sign; GOOD is the nearest in the vocabulary'],
    'great': ['GOOD', 'nearest sign in the vocabulary'], 'nice': ['GOOD', 'nearest sign in the vocabulary'],
    'pretty': ['BEAUTIFUL', 'nearest sign in the vocabulary'], 'lovely': ['BEAUTIFUL', 'nearest sign in the vocabulary'],
    'need': ['WANT', 'NEED has its own sign; WANT is the nearest in the vocabulary'],
    'wish': ['WANT', 'nearest sign in the vocabulary'],
    'would like': ['WANT', 'nearest sign in the vocabulary'],
    'assist': ['HELP', 'same meaning'], 'halt': ['STOP', 'same meaning'],
    'complete': ['FINISH', 'nearest sign in the vocabulary'], 'completed': ['FINISH', 'nearest sign in the vocabulary'],
    'already': ['FINISH', 'ASL uses FINISH for "already"'],
    'apologize': ['SORRY', 'same meaning'], 'apologies': ['SORRY', 'same meaning'], 'excuse me': ['SORRY', 'EXCUSE-ME has its own sign; SORRY is the nearest']
  };
  var PHRASES = ['thank you', 'would like', 'excuse me', 'how are you', 'what is up'];

  /* words ASL does not sign (or signs only through grammar). Dropped, with the reason logged. */
  var DROP = {
    'is': 'ASL has no sign for "is/am/are"', 'am': 'ASL has no sign for "is/am/are"', 'are': 'ASL has no sign for "is/am/are"',
    'was': 'ASL has no sign for "was/were" (time is shown with time signs)', 'were': 'ASL has no sign for "was/were"',
    'be': 'ASL has no sign for "be"', 'been': 'ASL has no sign for "be"', 'being': 'ASL has no sign for "be"',
    'the': 'ASL has no articles', 'a': 'ASL has no articles', 'an': 'ASL has no articles',
    'to': 'ASL has no sign for infinitive "to"', 'of': 'no sign for "of"', 'for': 'no sign for "for" here',
    'and': 'no sign for "and" in a simple list', 'do': 'helper verb, ASL shows the question with the face', 'does': 'helper verb, ASL shows the question with the face',
    'did': 'helper verb, ASL shows the question with the face',
    'can': 'CAN has its own sign, not in the vocabulary yet', 'could': 'CAN has its own sign, not in the vocabulary yet',
    'will': 'WILL has its own sign, not in the vocabulary yet', 'would': 'no sign needed here',
    'very': 'intensity is shown with the face', 'really': 'intensity is shown with the face', 'so': 'no sign needed here',
    'just': 'no sign needed here', 'that': 'no sign needed here', 'it': 'no sign needed here', 'there': 'no sign needed here'
  };
  var NEG = { 'not': 1, 'never': 1, "don't": 1 };
  var WH = { 'WHAT': 1, 'WHERE': 1, 'HOW': 1 };

  var CONTR = {
    "what's": 'what is', "where's": 'where is', "how's": 'how is', "that's": 'that is', "it's": 'it is', "there's": 'there is',
    "i'm": 'i am', "you're": 'you are', "we're": 'we are', "they're": 'they are', "i'd": 'i would', "you'd": 'you would',
    "i'll": 'i will', "you'll": 'you will', "let's": 'let us', "can't": 'can not', "won't": 'will not', "cannot": 'can not',
    "ain't": 'is not', "gonna": 'going to', "wanna": 'want to'
  };

  function normalise(s) {
    s = String(s).toLowerCase().replace(/[‘’]/g, "'");
    s = s.replace(/[^a-z0-9'?.!,;:\s]/g, ' ');
    s = s.replace(/\b[a-z']+/g, function (w) {
      if (CONTR[w]) return CONTR[w];
      if (/n't$/.test(w)) return w.slice(0, -3) + ' not';
      if (/'re$/.test(w)) return w.slice(0, -3) + ' are';
      if (/'m$/.test(w)) return w.slice(0, -2) + ' am';
      if (/'ll$/.test(w)) return w.slice(0, -3) + ' will';
      if (/'s$/.test(w)) return w.slice(0, -2);          // possessive: "anita's" -> "anita"
      return w.replace(/'/g, '');
    });
    return s;
  }

  /* clauses: split at . ! ? and also at commas, so the question face of "Hello, what is your name?" starts after "Hello" */
  function splitSentences(s) {
    var out = [], m, re = /([^.!?,;:]+)([.!?,;:]*)/g;
    while ((m = re.exec(s)) !== null) {
      var t = m[1].replace(/\s+/g, ' ').trim();
      if (!t) continue;
      out.push({ text: t, q: m[2].indexOf('?') >= 0 });
    }
    return out;
  }

  function lookup(w) { return EXACT[w] ? { g: EXACT[w] } : (APPROX[w] ? { g: APPROX[w][0], why: APPROX[w][1] } : null); }

  function doSentence(sent) {
    var words = sent.text.split(' ').filter(Boolean);
    var log = { dropped: [], approx: [], spelled: [], notInVocab: [], notes: [] };
    var items = [], i = 0, pendingNeg = false;

    function pushSign(g, from) {
      items.push({ kind: 'sign', gloss: g, from: from });
      if (EXTRA.indexOf(g) >= 0 && log.notInVocab.indexOf(g) < 0) log.notInVocab.push(g);
      if (pendingNeg && g !== 'NO') { items.push({ kind: 'sign', gloss: 'NO', from: 'not' }); pendingNeg = false; }
    }
    function isKnown(w) { return !!(lookup(w) || DROP[w] || NEG[w] || w === 'not' || w === 'never'); }

    while (i < words.length) {
      var w = words[i], w2 = words[i + 1], w3 = words[i + 2];
      // 3. name introduction: "my name is anita" / "name is anita" / "call me anita"
      if (w === 'my' && w2 === 'name' && w3 === 'is' && words[i + 3] && !/^\d+$/.test(words[i + 3])) {
        pushSign('MY', 'my'); pushSign('NAME', 'name'); items.push({ kind: 'spell', text: words[i + 3].toUpperCase(), from: words[i + 3], why: 'a name is always fingerspelled' });
        log.dropped.push({ word: 'is', why: DROP.is }); log.spelled.push(words[i + 3]); i += 4; continue;
      }
      if (w === 'name' && w2 === 'is' && w3 && !isKnown(w3)) {
        pushSign('NAME', 'name'); items.push({ kind: 'spell', text: w3.toUpperCase(), from: w3, why: 'a name is always fingerspelled' });
        log.dropped.push({ word: 'is', why: DROP.is }); log.spelled.push(w3); i += 3; continue;
      }
      if (w === 'call' && w2 === 'me' && w3) {
        pushSign('MY', 'call me'); pushSign('NAME', 'call me'); items.push({ kind: 'spell', text: w3.toUpperCase(), from: w3, why: 'a name is always fingerspelled' });
        log.spelled.push(w3); i += 3; continue;
      }
      // 4. phrases
      var ph = null;
      if (w2 && PHRASES.indexOf(w + ' ' + w2) >= 0) ph = w + ' ' + w2;
      if (w2 && w3 && PHRASES.indexOf(w + ' ' + w2 + ' ' + w3) >= 0) ph = w + ' ' + w2 + ' ' + w3;
      if (ph) {
        var n = ph.split(' ').length;
        if (ph === 'how are you') { pushSign('HOW', ph); pushSign('YOU', ph); log.dropped.push({ word: 'are', why: DROP.are }); log.notes.push('"how are you" is signed HOW YOU'); i += n; continue; }
        if (ph === 'what is up') { pushSign('WHAT', ph); log.dropped.push({ word: 'is up', why: 'idiom, WHAT is the nearest' }); i += n; continue; }
        var r = lookup(ph); pushSign(r.g, ph); if (r.why) log.approx.push({ word: ph, sign: r.g, why: r.why }); i += n; continue;
      }
      // 7. negation
      if (NEG[w]) { pendingNeg = true; i++; continue; }
      // 5. lookup
      var hit = lookup(w);
      if (hit) {
        pushSign(hit.g, w);
        if (hit.why) log.approx.push({ word: w, sign: hit.g, why: hit.why });
        i++; continue;
      }
      // 6. drop
      if (DROP[w]) { log.dropped.push({ word: w, why: DROP[w] }); i++; continue; }
      // 9. unknown -> fingerspell (letters only, up to 12)
      if (/^[a-z]+$/.test(w) && w.length <= 12) {
        items.push({ kind: 'spell', text: w.toUpperCase(), from: w, why: 'not in the vocabulary' }); log.spelled.push(w);
        if (pendingNeg) { items.push({ kind: 'sign', gloss: 'NO', from: 'not' }); pendingNeg = false; }
      } else {
        log.dropped.push({ word: w, why: /^\d+$/.test(w) ? 'numbers are not supported yet' : 'too long to spell, skipped' });
      }
      i++;
    }
    if (pendingNeg) items.push({ kind: 'sign', gloss: 'NO', from: 'not' });

    // 8. ASL order: question words go last ("what is your name" -> YOU NAME WHAT); "how you" stays together
    var hasWh = items.some(function (it) { return it.kind === 'sign' && WH[it.gloss]; });
    if (hasWh) {
      var idiom = items.length === 2 && items[0].gloss === 'HOW' && items[1].gloss === 'YOU';
      if (!idiom) {
        var wh = items.filter(function (it) { return it.kind === 'sign' && WH[it.gloss]; });
        var rest = items.filter(function (it) { return !(it.kind === 'sign' && WH[it.gloss]); });
        if (wh.length && items.indexOf(wh[0]) !== items.length - wh.length) log.notes.push('question word moved to the end (ASL order)');
        items = rest.concat(wh);
      }
    }
    // 10. face
    var face = 'neutral';
    // speech recognition gives no "?", so a sentence that starts with a helper verb + subject also counts as a yes/no question
    var auxStart = /^(do|does|did|can|could|will|would|is|are|am|was|were)$/.test(words[0]) && words.length > 2;
    if (hasWh) face = 'wh';
    else if (sent.q || auxStart) face = 'yn';
    if (face === 'wh') log.notes.push('face: eyebrows down, head forward (wh-question)');
    if (face === 'yn') log.notes.push('face: eyebrows up, head forward (yes/no question)');
    return { text: sent.text + (sent.q ? '?' : ''), items: items, face: face, log: log };
  }

  function translate(input) {
    var sents = splitSentences(normalise(input)).map(doSentence).filter(function (s) { return s.items.length; });
    var all = [];
    sents.forEach(function (s) { s.items.forEach(function (it) { all.push(it); }); });
    return {
      input: input, sentences: sents,
      gloss: sents.map(function (s) {
        return s.items.map(function (it) { return it.kind === 'sign' ? it.gloss : it.text.split('').join('-'); }).join(' ') + (s.face === 'wh' ? ' (wh?)' : s.face === 'yn' ? ' (y/n?)' : '');
      }).join(' / '),
      counts: {
        signed: all.filter(function (x) { return x.kind === 'sign'; }).length,
        spelled: all.filter(function (x) { return x.kind === 'spell'; }).length,
        dropped: sents.reduce(function (a, s) { return a + s.log.dropped.length; }, 0)
      }
    };
  }

  var api = { translate: translate, normalise: normalise, VOCAB: VOCAB, EXTRA: EXTRA };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SignRules = api;
})(typeof window !== 'undefined' ? window : this);
