'use strict';
// Plain rules, no AI, that sort an answer to an outreach email. They never decide more than the words say:
//   unsubscribe  the whole answer is a wish to be left alone      -> the contact is stopped
//   maybe_stop   such a wish may be in there                      -> the person reads it before anything else goes out
//   bounced      the address does not exist                       -> the contact is stopped
//   auto_reply   an automatic note, a delay or a full mailbox     -> changes nothing
//   other        a normal answer
const AUTO=/^(automatic reply|auto(?:matic)?[- ]?reply|autoreply|out of (?:the )?office|abwesen|automatische antwort|réponse automatique|absence|respuesta automática|risposta automatica|resposta automática|automatisch antwoord|afwezig)/i;
const BOUNCE=/^(undeliverable|undelivered|delivery (?:status notification|has failed|failure)|mail delivery (?:failed|subsystem)|returned mail|unzustellbar|non remis|no se puede entregar|onbestelbaar|non recapitabile|não é possível entregar)/i;
const ROBOT=/^(mailer-daemon|postmaster|microsoftexchange[^@]*)@/i;
// Not the address's fault: the email can still arrive, or the mailbox is full for now.
const FOR_NOW=/\b(delay(?:ed)?|will (?:keep|continue) (?:on )?(?:re)?trying|still trying|mailbox (?:is )?full|quota|over (?:its )?limit|temporar(?:y|ily)|try again later|verzögert|postfach (?:ist )?voll|boîte (?:de réception )?pleine|buzón lleno)\b/i;
// The part below one of these lines is our own email, quoted.
const QUOTE=/(?:^|\s)(?:>|-{2,}\s*(?:original|ursprüngliche|message d.origine|mensaje original|forwarded)|_{8,}|(?:from|von|de|da|van|od)\s?:\s|(?:on|am|le|el|il|em|op)\s[^\n]{4,120}?(?:wrote|schrieb|a écrit|escribió|ha scritto|escreveu|schreef)\s*:)/i;

const GREETING=/^(?:hi|hello|hey|dear|hallo|guten tag|bonjour|hola|ciao|olá|beste|geachte)(?:\s[\p{L}.'-]+){0,3}\s*[,!.]\s*/iu;
const CLOSING=/[\s,.!]*(?:thanks|thank you|many thanks|regards|best|best regards|kind regards|cheers|danke|vielen dank|viele grüße|mit freundlichen grüßen|merci|cordialement|gracias|saludos|grazie|obrigad[oa]|bedankt|groet(?:en|jes)?)(?:[\s,.!]+[\p{L}.'-]+){0,4}[\s.!]*$/iu;
const POLITE=/^(?:please|pls|kindly|bitte|s.il vous pla[iî]t|merci de|por favor|per favore|per cortesia|graag|alstublieft|proszę)\s+/i;
// The whole answer is one of these.
const CLEAR=new RegExp('^(?:'+[
 'stop(?: it| this| now)?(?:,? (?:please|thanks?|thank you))?','stop (?:e-?mailing|writing|contacting|messaging|sending)(?: to)?(?: me| us)?(?: (?:e-?mails?|messages))?(?: again)?',
 'unsubscribe(?: me| us)?','opt[- ]?out','remove(?: me| us| this (?:e-?mail )?address| my (?:e-?mail )?address| our address)?(?: from (?:your|this|the|all)(?: mailing| e-?mail)? (?:lists?|database|system))?',
 'take (?:me|us) off(?: (?:your|this|the)(?: mailing| e-?mail)? list)?',
 '(?:do not|don.?t|never) (?:e-?mail|contact|write(?: to)?|message|send(?: me| us)?)(?: me| us)?(?: (?:any ?more|more|further|other))?(?: (?:e-?mails?|messages))?(?: again| any ?more| any longer)?',
 'no (?:more|further) (?:e-?mails?|messages|contact)',
 // German, French, Spanish, Italian, Portuguese, Dutch, Polish, Arabic, Urdu
 'stopp','abmelden','austragen','(?:keine|bitte keine) (?:weiteren )?(?:e-?mails?|nachrichten)(?: mehr)?','(?:schreiben|kontaktieren) sie (?:mir|mich|uns) nicht (?:mehr|wieder)','nicht mehr (?:schreiben|kontaktieren|anschreiben)',
 '(?:me |nous )?d[ée]sabonner','d[ée]sinscri(?:re|ption)','arr[êe]tez','ne (?:plus|pas) (?:me |nous )?(?:contacter|[ée]crire)','ne me (?:contactez|recontactez) plus',
 'baja','darme de baja','cancelar(?: la)? suscripci[óo]n','no me (?:escriba|contacte|escriban|contacten)(?: m[áa]s)?',
 'cancellami','cancellatemi','disiscriv(?:imi|etemi)','non (?:contattatemi|contattarmi|scrivetemi|scrivermi)(?: pi[ùu])?',
 'descadastrar','remover','remova(?:-me)?','n[ãa]o (?:me )?(?:contate|contacte|escreva)m?(?: mais)?',
 'afmelden','uitschrijven','(?:geen|graag geen) (?:e-?mails?|berichten) meer','stop met (?:mailen|schrijven)',
 'wypisz(?: mnie)?','nie (?:pisz|kontaktuj)(?:cie)?(?: si[ęe])?(?: (?:do mnie|ze mn[ąa]))?(?: wi[ęe]cej)?',
 'توقف','إلغاء الاشتراك','لا تراسلني','بند کریں'
].join('|')+')$','iu');
const CLEAR_SUBJECT=/^(?:(?:re|aw|sv|antw|rif)\s*:\s*)*(?:stop|unsubscribe|remove(?: me)?|abmelden|désabonner|desinscription|baja|afmelden)[.!]*$/i;
// Somewhere in the answer, so it may mean stop, or may mean something else.
const MAYBE=/\b(?:stop(?:p|ped)?|unsubscribe|opt(?:ing)?[- ]?out|remove (?:me|us|my|our)|take (?:me|us|my (?:name|address|e-?mail)|our (?:name|address|e-?mail)) off|(?:delete|erase) (?:me|us|my|our)|(?:go|stay) away|fuck|piss off|no,? thank|(?:did not|didn.?t|never) (?:ask|sign|subscribe|agree|consent)|not (?:write|e-?mail|contact)|(?:do not|don.?t|never|not) (?:e-?mail|contact|write|message|send)|(?:do not|don.?t|never|not) (?:ever|please|you ever) (?:e-?mail|contact|write|message|send)|(?:cease|quit|refrain|desist)|no (?:more|further) (?:e-?mail|message|contact)|(?:do not|don.?t|no longer) (?:need|want|wish)[^.?!]{0,30}(?:e-?mails?|messages|contact)|leave (?:me|us) alone|not interested|no interest|spam|unsolicited|gdpr|dsgvo|rgpd|complain(?:t|ing)?|lawyer|legal action|how did you get (?:my|our|this)|abmelden|austragen|keine weiteren|nicht mehr|keine (?:e-?)?mails?|lösch(?:en|t)|streichen sie|kein interesse|unerwünscht|désabonner|desabonner|désinscrire|ne plus|ne (?:m.|me |nous )?(?:écriv|contact|envoy|sollicit)[a-zé]*|retire[rz](?:-| )?(?:moi|nous|me|mon)?|supprime[rz]|arrêtez|pas intéressé|baja|no me (?:escrib|contact|env[ií])|no (?:nos|me) (?:vuelv|mand)|dej(?:e|en|a) de|elim[ií]n|qu[ií]t(?:e|a|en)(?:me|nos)|b[oó]rr(?:e|a|en)(?:me|nos)|no estoy interesad|no nos interesa|cancellami|disiscriv|non (?:contatt|scriv|mandat|inviat|mi scriv|mi contatt)|smett|toglie|rimuov|non interessat|descadastrar|remova|pare(?:m)? de|n[ãa]o (?:me |nos )?(?:envi|escrev|contat|contact|mand)|não tenho interesse|sem interesse|afmelden|uitschrijven|geen interesse|geen e-?mail|wypisz|nie pisz|nie jestem zainteresowan|verwijder (?:mij|ons|mijn)|niet meer)|توقف|لا ترسل|لا تراسل|لا تتواصل|إلغاء|احذف|بند کر|نہ بھیج|رابطہ نہ/iu;

/** The new words of an answer: without our own quoted email. */
function ownWords(text){
 const value=String(text||'').replace(/\s+/g,' ').trim(),at=value.search(QUOTE);
 return (at>=0?value.slice(0,at):value).trim();
}
function core(text){
 let value=ownWords(text).replace(GREETING,'').replace(CLOSING,'').trim();
 value=value.replace(/[\s.!,;:)\]"”'’-]+$/u,'').replace(POLITE,'');
 return value.replace(/,?\s+(?:please|bitte|s.il vous pla[iî]t|por favor|per favore|alstublieft)$/iu,'').trim();
}

function classify(from,subject,preview=''){
 const title=String(subject||'').trim(),text=String(preview||'');
 if(ROBOT.test(from)||BOUNCE.test(title))return FOR_NOW.test(title+' '+text)?'auto_reply':'bounced';
 if(AUTO.test(title))return 'auto_reply';
 if(CLEAR_SUBJECT.test(title)||CLEAR.test(core(text)))return 'unsubscribe';
 return MAYBE.test(ownWords(text))?'maybe_stop':'other';
}

module.exports={classify,ownWords};
