// How to say each name: a respelling for the player, and the phonemes the clips in audio/ are made from.
// Common English pronunciations. Many of these names have more than one accepted form.
(function (root) {
  "use strict";
  const T = `
Andromeda|an-DROM-eh-duh|ænˈdɹɑːmədə
Antlia|ANT-lee-uh|ˈæntliə
Apus|AY-pus|ˈeɪpəs
Aquarius|uh-KWAIR-ee-us|əkwˈɛɹiəs
Aquila|AK-wil-uh|ˈækwɪlə
Ara|AIR-uh|ˈɛɹə
Aries|AIR-eez|ˈɛɹiːz
Auriga|or-EYE-guh|ɔːɹˈaɪɡə
Boötes|boh-OH-teez|boʊˈoʊɾiːz
Caelum|SEE-lum|sˈiːləm
Camelopardalis|kuh-MEL-oh-PAR-duh-lis|kəmˌɛloʊpˈɑːɹdəlɪs
Cancer|KAN-ser|kˈænsɚ
Canes Venatici|KAY-neez veh-NAT-ih-sigh|kˈeɪniːz vənˈæɾɪsaɪ
Canis Major|KAY-nis MAY-jer|kˈeɪnɪs mˈeɪdʒɚ
Canis Minor|KAY-nis MY-ner|kˈeɪnɪs mˈaɪnɚ
Capricornus|KAP-rih-KOR-nus|kˌæpɹɪkˈɔːɹnəs
Carina|kuh-RYE-nuh|kəɹˈaɪnə
Cassiopeia|KASS-ee-oh-PEE-uh|kˌæsioʊpˈiːə
Centaurus|sen-TOR-us|sɛntˈɔːɹəs
Cepheus|SEE-fee-us|sˈiːfiəs
Cetus|SEE-tus|sˈiːɾəs
Chamaeleon|kuh-MEE-lee-un|kəmˈiːliən
Circinus|SUR-sin-us|sˈɜːsɪnəs
Columba|kuh-LUM-buh|kəlˈʌmbə
Coma Berenices|KOH-muh bair-uh-NYE-seez|kˈoʊmə bˌɛɹənˈaɪsiːz
Corona Austrina|kuh-ROH-nuh aw-STRY-nuh|kəɹˈoʊnə ɔːstɹˈaɪnə
Corona Borealis|kuh-ROH-nuh bor-ee-AL-is|kəɹˈoʊnə bˌɔːɹiˈælɪs
Corvus|KOR-vus|kˈɔːɹvəs
Crater|KRAY-ter|kɹˈeɪɾɚ
Crux|KRUKS|kɹˈʌks
Cygnus|SIG-nus|sˈɪɡnəs
Delphinus|del-FYE-nus|dɛlfˈaɪnəs
Dorado|duh-RAH-doh|dəɹˈɑːdoʊ
Draco|DRAY-koh|dɹˈeɪkoʊ
Equuleus|eh-KWOO-lee-us|ɪkwˈuːliəs
Eridanus|eh-RID-uh-nus|ɪɹˈɪdənəs
Fornax|FOR-naks|fˈɔːɹnæks
Gemini|JEM-in-eye|dʒˈɛmɪnaɪ
Grus|GRUSS|ɡɹˈʌs
Hercules|HUR-kyoo-leez|hˈɜːkjuːliːz
Horologium|hor-uh-LOH-jee-um|hˌɔːɹəlˈoʊdʒiəm
Hydra|HY-druh|hˈaɪdɹə
Hydrus|HY-drus|hˈaɪdɹəs
Indus|IN-dus|ˈɪndəs
Lacerta|luh-SUR-tuh|ləsˈɜːɾə
Leo|LEE-oh|lˈiːoʊ
Leo Minor|LEE-oh MY-ner|lˈiːoʊ mˈaɪnɚ
Lepus|LEE-pus|lˈiːpəs
Libra|LEE-bruh|lˈiːbɹə
Lupus|LOO-pus|lˈuːpəs
Lynx|LINKS|lˈɪŋks
Lyra|LYE-ruh|lˈaɪɹə
Mensa|MEN-suh|mˈɛnsə
Microscopium|my-kruh-SKOH-pee-um|mˌaɪkɹəskˈoʊpiəm
Monoceros|muh-NOSS-er-us|mənˈɑːsɚɹəs
Musca|MUSS-kuh|mˈʌskə
Norma|NOR-muh|nˈɔːɹmə
Octans|OK-tanz|ˈɑːktænz
Ophiuchus|off-ee-YOO-kus|ˌɑːfiˈuːkəs
Orion|oh-RYE-un|oʊɹˈaɪən
Pavo|PAY-voh|pˈeɪvoʊ
Pegasus|PEG-uh-sus|pˈɛɡəsəs
Perseus|PUR-see-us|pˈɜːsiəs
Phoenix|FEE-niks|fˈiːnɪks
Pictor|PIK-ter|pˈɪktɚ
Pisces|PYE-seez|pˈaɪsiːz
Piscis Austrinus|PYE-sis aw-STRY-nus|pˈaɪsɪs ɔːstɹˈaɪnəs
Puppis|PUP-is|pˈʌpɪs
Pyxis|PIK-sis|pˈɪksɪs
Reticulum|reh-TIK-yuh-lum|ɹɪtˈɪkjələm
Sagitta|suh-JIT-uh|sədʒˈɪɾə
Sagittarius|saj-ih-TAIR-ee-us|sˌædʒɪtˈɛɹiəs
Scorpius|SKOR-pee-us|skˈɔːɹpiəs
Sculptor|SKULP-ter|skˈʌlptɚ
Scutum|SKYOO-tum|skjˈuːɾəm
Serpens|SUR-punz|sˈɜːpənz
Sextans|SEKS-tunz|sˈɛkstənz
Taurus|TOR-us|tˈɔːɹəs
Telescopium|tel-ih-SKOH-pee-um|tˌɛlɪskˈoʊpiəm
Triangulum|try-ANG-gyuh-lum|tɹaɪˈæŋɡjələm
Triangulum Australe|try-ANG-gyuh-lum aw-STRAY-lee|tɹaɪˈæŋɡjələm ɔːstɹˈeɪliː
Tucana|too-KAY-nuh|tuːkˈeɪnə
Ursa Major|UR-suh MAY-jer|ˈɜːsə mˈeɪdʒɚ
Ursa Minor|UR-suh MY-ner|ˈɜːsə mˈaɪnɚ
Vela|VEE-luh|vˈiːlə
Virgo|VUR-goh|vˈɜːɡoʊ
Volans|VOH-lanz|vˈoʊlænz
Vulpecula|vul-PEK-yuh-luh|vʌlpˈɛkjələ
Acamar|AK-uh-mar|ˈækəmɑːɹ
Achernar|AK-er-nar|ˈækɚnɑːɹ
Acrux|AY-kruks|ˈeɪkɹʌks
Adhara|ad-HAR-uh|ædhˈɑːɹə
Al Na'ir|al-NAIR|ælnˈɛɹ
Albireo|al-BEER-ee-oh|ælbˈɪɹioʊ
Aldebaran|al-DEB-uh-run|ældˈɛbəɹən
Algol|AL-gol|ˈælɡɑːl
Alioth|AL-ee-oth|ˈæliɑːθ
Alkaid|AL-kade|ˈælkeɪd
Alnilam|AL-nih-lam|ˈælnɪlæm
Alnitak|AL-nih-tak|ˈælnɪtæk
Alphard|AL-fard|ˈælfɑːɹd
Alphecca|al-FEK-uh|ælfˈɛkə
Alpheratz|AL-fuh-rats|ˈælfəɹæts
Altair|al-TAIR|æltˈɛɹ
Ankaa|AN-kuh|ˈæŋkə
Antares|an-TAIR-eez|æntˈɛɹiːz
Arcturus|ark-TOOR-us|ɑːɹktˈʊɹəs
Atria|AH-tree-uh|ˈɑːtɹiə
Avior|AV-ee-or|ˈæviɔːɹ
Bellatrix|BEL-uh-triks|bˈɛlətɹɪks
Betelgeuse|BET-ul-jooz|bˈɛɾəldʒuːz
Canopus|kuh-NOH-pus|kənˈoʊpəs
Capella|kuh-PEL-uh|kəpˈɛlə
Castor|KASS-ter|kˈæstɚ
Deneb|DEN-eb|dˈɛnɛb
Denebola|deh-NEB-oh-luh|dənˈɛbələ
Diphda|DIF-duh|dˈɪfdə
Dubhe|DOOB-huh|dˈuːbhə
Elnath|EL-nath|ˈɛlnæθ
Eltanin|EL-tuh-nin|ˈɛltənɪn
Enif|EE-nif|ˈiːnɪf
Fomalhaut|FOH-mul-hawt|fˈoʊməlhɔːt
Gacrux|GAK-ruks|ɡˈækɹʌks
Gienah|JEE-nuh|dʒˈiːnə
Hadar|HAH-dar|hˈɑːdɑːɹ
Hamal|HAM-ul|hˈæməl
Kaus Australis|KOWSS ow-STRAH-lis|kˈaʊs aʊstɹˈɑːlɪs
Kochab|KOH-kab|kˈoʊkæb
Markab|MAR-kab|mˈɑːɹkæb
Menkar|MEN-kar|mˈɛnkɑːɹ
Menkent|MEN-kent|mˈɛnkɛnt
Merak|MER-ak|mˈɛɹæk
Miaplacidus|mee-uh-PLASS-ih-dus|mˌiːəplˈæsɪdəs
Mimosa|mih-MOH-suh|mɪmˈoʊsə
Mintaka|MIN-tuh-kuh|mˈɪntəkə
Mirach|MY-rak|mˈaɪɹæk
Mirfak|MEER-fak|mˈɪɹfæk
Mizar|MY-zar|mˈaɪzɑːɹ
Nunki|NUN-kee|nˈʌnkiː
Peacock|PEE-kok|pˈiːkɑːk
Polaris|puh-LAIR-is|pəlˈɛɹɪs
Pollux|POL-uks|pˈɑːləks
Procyon|PROH-see-on|pɹˈoʊsiɑːn
Rasalhague|RAH-sul-hayg|ɹˈɑːsəlheɪɡ
Regulus|REG-yuh-lus|ɹˈɛɡjələs
Rigel|RYE-jul|ɹˈaɪdʒəl
Rigil Kentaurus|RYE-jul ken-TOR-us|ɹˈaɪdʒəl kɛntˈɔːɹəs
Sabik|SAH-bik|sˈɑːbɪk
Schedar|SHED-er|ʃˈɛdɚ
Shaula|SHAW-luh|ʃˈɔːlə
Sirius|SEER-ee-us|sˈɪɹiəs
Spica|SPY-kuh|spˈaɪkə
Suhail|soo-HAYL|suːhˈeɪl
Vega|VAY-guh|vˈeɪɡə
Zubenelgenubi|zoo-BEN-el-jeh-NOO-bee|zuːbˌɛnəldʒənˈuːbiː`;
  const names = Object.fromEntries(T.trim().split("\n").map((l) => { const [n, text, ipa] = l.split("|"); return [n, { text, ipa }]; }));
  const file = (n) => "audio/" + n.normalize("NFD").toLowerCase().replace(/[^a-z ]/g, "").replace(/ /g, "-") + ".mp3";
  const api = { names, file };
  if (typeof module !== "undefined") module.exports = api;
  else root.Say = api;
})(this);
