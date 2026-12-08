// demo/jar-index.js: written by tools/jar-index.mjs, do not edit. Where the records of the files demo/jar.js reads sit in the
// table of contents (central directory) of Mojang's client jars: numbers only (offsets and lengths), never names or game data.
// wanted: the fingerprint of jar.js WANTED these runs were made for (a different one: the whole directory is read, as before)
// jars: SHA-1 → {size, cd: [offset, size], runs: [[offset, length], …]} (version 26.4, 26.3)
export default {
    wanted: 177853614,
    jars: {
        '4c2bf9e253762186ec9d85a4583ace96caa2a82e': {size: 42626456, cd: [38965432, 3661002], runs: [[39406654,39553],[39470933,144792],[39621694,97],[39626925,10487],[39668253,2369],[39678456,2860],[39698608,96],[39704181,5535],[39722548,795],[39732393,414],[39747416,1540],[39761176,215],[39772669,21727],[39800667,37428],[39842215,25840],[40589983,225389],[40827626,1040],[40862509,14650],[40947286,135909],[41960617,125735],[42241270,261077]]},   // 26.4: 9162 files, 1.06 of 3.66 MB
        'e877b6a07acd633fb3bb475002175cec036e7b87': {size: 41483720, cd: [37926585, 3557113], runs: [[38344525,39445],[38408135,142559],[38556663,97],[38561894,10487],[38603222,2369],[38613425,2860],[38633263,96],[38638836,5535],[38657203,795],[38667048,414],[38681302,1540],[38695076,215],[38706443,21410],[38734124,36962],[38775206,25840],[39489306,223416],[39724184,954],[39758474,14321],[39842693,130432],[40830360,123291],[41106009,253977]]},   // 26.3: 8969 files, 1.04 of 3.56 MB
    },
};
