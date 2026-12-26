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
 '(?:do not|don.?t|never) (?:(?:e-?)?mail|contact|write(?: to)?|message|send(?: me| us)?)(?: me| us)?(?: (?:any ?more|more|further|other))?(?: (?:e-?mails?|messages))?(?: again| any ?more| any longer)?',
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
const LETTER='[\\p{L}\\p{N}_]';
const MAYBE=new RegExp('(?<!'+LETTER+')(?:'+[
 'stop(?:p|ped|s)?','stopping (?:the|these|this|your|all)','unsubscrib[a-z]*','opt(?:ing)?[- ]?out','enough (?:e-?mails?|messages)','get lost',
 '(?:remove|delete|erase|take off) (?:me|us|this (?:contact|address|e-?mail)|(?:my|our) (?:name|e-?mail|address|details|data|info|contact))',
 'take (?:me|us|(?:my|our) (?:name|e-?mail|address|details|data|info|contact)) (?:off|out)','(?:go|stay) away','fuck','piss off','no,? thank(?:s| you)(?! for)',
 '(?:did not|didn.?t|never) (?:ask|sign(?:ed)? up|subscribed?|agreed?|consent(?:ed)?)',
 '(?:do not|don.?t|never|not)(?: ever| please| you ever)? (?:(?:e-?)?mail|contact|write|message|send|reach out|get in touch|follow up|bother (?:me|us))',
 '(?:cease|quit|refrain|desist)','no (?:more|further) (?:e-?mails?|messages?|contact)',
 '(?:do not|don.?t|no longer) (?:need|want|wish)[^.?!]{0,30}(?:e-?mails?|messages|contact)','leave (?:me|us) alone','not interested','no interest','spam[a-z]*','unsolicited',
 'gdpr','dsgvo','rgpd','complain(?:t|ing)?','(?:my|our) lawyers?','legal action','how did you get (?:my|our|this)','abmeld[a-z]*','austrag[a-z]*',
 '(?:bitte )?keine weiteren (?:e-?mails?|mails?|nachrichten|anfragen|zusendungen|kontakt\\w*)','bitte keine weiteren',
 'nicht mehr (?:zu )?(?:schreib|kontakt|anschreib|anmail|melde|erhalten|bekommen|angeschrieben)\\w*',
 '(?:schreib|kontaktier|mail|meld)\\w*[^.?!]{0,30} (?:nicht mehr|nie wieder|nie mehr)','(?:bitte |mir |uns )keine (?:e-?)?(?:mails?|nachrichten|werbung)',
 'keine (?:e-?)?(?:mails?|nachrichten|werbung) (?:mehr|schicken|senden|erhalten)','unterlassen sie','lösch(?:en|t) (?:sie )?(?:bitte )?(?:mich|uns|mein|unser)\\w*',
 '(?:meine|unsere) (?:daten|adresse|e-?mail\\S*)[^.?!]{0,20} (?:zu )?(?:lösch|entfern)','streichen sie (?:mich|uns|mein|unser)',
 'nehm(?:en|t) (?:sie )?(?:bitte )?(?:mich|uns|mein\\w*|unser\\w*)[^.?!]{0,20} (?:von|aus)','(?:aus|von) (?:dem|ihrem|eurem|deinem) (?:e-?mail-?|mail-?|news)?(?:letter-?)?verteiler','hör(?:en|t)? (?:sie )?(?:bitte )?auf','kein bedarf','lass(?:en|t)? (?:sie )?(?:mich|uns) (?:bitte )?in ruhe',
 '(?:möchte|will|wollen|möchten|wünsche)n? [^.?!]{0,20}keine [^.?!]{0,20}(?:e-?mails?|mails?|nachrichten|werbung)','kein interesse','unerwünscht','désabonn[a-zé]*','desabonn[a-zé]*',
 'd[ée]sinscri[a-z]*','ne plus','ne (?:m.|me |nous )?(?:écriv|contactez|envoy|sollicit)[a-zé]*','n.(?:écri|envoy)[a-zé]* (?:plus|rien)','retire[rz](?:-| )(?:moi|nous)',
 '(?:me|nous) (?:retirer|supprimer|enlever)','(?:retire|supprime|enleve|enlève)[rz] (?:mon|mes|notre|nos) (?:adresse|nom|e-?mail|mail|coordonn|donn|contact)[a-zé]*',
 'supprimez-(?:moi|nous)','enlevez-(?:moi|nous)','laissez-(?:moi|nous) tranquilles?','arr[êe]te[rz]','cessez','ne (?:souhait|veu|voul|désir)[a-zé]* (?:pas|plus) (?:être|recevoir)',
 'pas intéressée?s?','baja','no me (?:escrib|contact|env[ií])[a-zéíá]*','no (?:nos|me) (?:vuelv|mand)[a-z]*','no (?:escrib|env[ií]|mand|contact)[a-zéíáó]* (?:m[áa]s|nada)',
 'no (?:me |nos )?(?:quiero|queremos|deseo|deseamos)[^.?!]{0,20}(?:recib|correos|e-?mails?|mensajes)[a-z]*','dej(?:e|en|a) de','d[ée]j(?:e|en|a)(?:me|nos) en paz',
 'elim[ií]n(?:e|en|a)(?:me|nos)','elim[ií]n[a-z]* (?:mi|mis|nuestr[oa]s?) (?:correo|e-?mail|direcci|dato|nombre|contacto)[a-zó]*','qu[ií]t(?:e|a|en)(?:me|nos)',
 's[áa](?:que|ca|quen)(?:me|nos)','b[oó]rr(?:e|a|en)(?:me|nos)','no estoy interesad[oa]','no (?:nos|me) interesa(?! (?:el|la|los|las) )','no (?:me |nos )?molest[a-zé]*','cancella(?:te)?(?:mi|ci)','disiscriv[a-z]*',
 'non (?:contatt|scriv|mandat|inviat|mi scriv|ci scriv|mi contatt|ci contatt|mi mand|mi invi)[a-z]*',
 'non (?:vogl|desider)[a-z]*[^.?!]{0,20} (?:ricever|e-?mail|messaggi)[a-z]*','smett[a-z]*','basta (?:e-?mail|mail|messaggi|così|con)','mi (?:cancelli|tolga|rimuova)','aufhören','dejad de','togli(?:e(?:te)?)?(?:mi|ci)','rimuov(?:i|ete)(?:mi|ci)',
 'rimuov[a-z]* (?:il mio|la mia|i miei|il nostro|la nostra|i nostri) (?:indirizz|e-?mail|mail|contatt|nom|dat)[a-z]*','lascia(?:te)?(?:mi|ci) in pace',
 'non (?:mi |ci )?interessa[a-z]*(?! (?:il|la|lo|i|gli|le) )','descadastr[a-z]*','remova(?:m)?-(?:me|nos)',
 '(?:remova|retire|exclua|apague)m? (?:o |a |os )?(?:meu|minha|meus|nosso|nossa|nossos) (?:e-?mail|nome|endere|contato|dado)[a-zç]*','me (?:tire|remova|retire|exclua)m? d[aeo]s?[a-z]*','cancel(?:e|ar) (?:a |o )?(?:minha|meu)',
 '(?:tire|retire|exclua)m?-(?:me|nos)','parem? de (?:me |nos )?(?:envi|escrev|mand|contat|contact)[a-z]*','n[ãa]o (?:me |nos )(?:envi|escrev|contat|contact|mand)[a-z]*',
 'n[ãa]o (?:envie|escreva|contate|contacte|mande)m?','n[ãa]o (?:me |nos )?(?:quer|desej)[a-z]*[^.?!]{0,20} (?:receb|e-?mails?|contato|mensagens)[a-z]*','não tenho interesse',
 'sem interesse','n[ãa]o (?:me|nos) interessa','afmeld[a-z]*','uitschrijv[a-z]*','geen interesse','geen (?:e-?)?mails?(?: meer| ontvangen| sturen)',
 '(?:mail|schrijf|benader|contacteer)[a-z]* [^.?!]{0,20}niet meer','niet meer (?:mailen|schrijven|benaderen|contacteren|ontvangen)',
 'niet te (?:contacteren|mailen|benaderen)','schrijf (?:mij|me|ons) uit','verwijder (?:mij|me|ons|mijn)','haal (?:mij|me|ons)','laat (?:mij|me|ons) met rust','wypis[a-z]*','nie pisz[a-z]*',
 'nie (?:chc|życz)[a-zęąy]*','nie jestem zainteresowan[a-z]*'
].join('|')+')(?!'+LETTER+')|(?:'+[
 'توقف','أوقف','لا ترسل','لا تراسل','لا تتواصل','لا تتصل','لا (?:أريد|اريد|نريد|أرغب|نرغب)[^.؟!]{0,20}(?:رسائل|رسالة|بريد|تواصل|استلام|مراسل)','عدم (?:المراسلة|التواصل|الإرسال|الاتصال)','(?:إلغاء|الغاء) الاشتراك','براہ (?:کرم|مہربانی) بند کر',
 'احذف(?:ني|وني|نا|ونا)','احذف(?:وا)? (?:بريدي|عنواني|اسمي|بياناتي)','(?:ای ?میل|میسج|پیغام|رابطہ)[^.؟!]{0,30}بند کر','(?:ای ?میل|رابطہ|میسج|پیغام) (?:نہ|مت)',
 '(?:نہ|مت) (?:بھیج|لکھ)','(?:مجھے|ہمیں|میرا|ہمارا|فہرست|لسٹ)[^.؟!]{0,30}نکال'
].join('|')+')','iu');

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

// A wish to stop stands in the first lines, and a very long text would take seconds to read.
const LONGEST=2000;
function classify(from,subject,preview=''){
 const title=String(subject||'').slice(0,LONGEST).trim(),text=String(preview||'').slice(0,LONGEST);
 if(ROBOT.test(from)||BOUNCE.test(title))return FOR_NOW.test(title+' '+text)?'auto_reply':'bounced';
 if(AUTO.test(title))return 'auto_reply';
 if(CLEAR_SUBJECT.test(title)||CLEAR.test(core(text)))return 'unsubscribe';
 return MAYBE.test(ownWords(text))?'maybe_stop':'other';
}

module.exports={classify,ownWords};
