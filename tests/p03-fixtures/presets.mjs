// Dimensions, elevations and signed margins are in mm. Synthetic cargo identities only.
const titles = [
  'Dört kenarda tam temas', 'Konturda +0,62 mm boşluk', 'Konturda −0,38 mm ihlal',
  'Sağ konumda doğru yön', 'Aynı paletin sola aktarımı', 'Sola aktarımda varsayımsal 180° dönüş',
  'RR konumunda çelişen tavan ölçüleri', '1 mm kenar ihlali', 'Üst katta 1 mm kenar ihlali',
  'İki kutu arasında yüzey teması', 'Hacimsel çakışma', 'Desteksiz yükseltilmiş kutu',
  'İkinci katın tam desteği', 'Üçüncü katın tam desteği', 'Yan yana iki desteğin birleşimi',
  'Destekler arasında 10 mm boşluk', 'Örtüşen destek yüzeylerinin birleşimi', 'İstiflemeye kapalı alt kutu',
  'Alt kutunun istif izni bilinmiyor', 'İzinsiz yatay dönüş', 'İzinsiz yan yatırma',
  'Kutu ölçüsünün değiştirilmesi', 'Yinelenen fiziksel parça kimliği', 'Hesaba katılmayan parça',
  'Açıkça yerleştirilmemiş parça', 'Boş plan', 'Sonlu olmayan ve geçersiz sayılar',
  'İç kırılma noktasında alçalan tavan', 'Kademeli tavanda tam sınır teması',
  '18 SBS konumunda yön eşlemesi', 'İki kez 180° döndürme', 'Bilinmeyen palet döndürme izni',
  'Profil içeriği ile kayıtlı imza uyuşmuyor', 'Kargo değiştiğinde eskiyen rapor',
  'Geçmiş planda tanımsız profil', 'mm ve cm gidiş dönüşü', 'Fiziksel referans düzlemi bilinmiyor',
  'Uzun yükün uçak konumuna aktarımı', '30 mm düşey tampon devre dışı', 'Operasyonel onay sınırı'
];
const idOf = n => 'P03-T' + String(n).padStart(2,'0');
const cargo = (id = 'A', w = 100, l = 100, h = 100, coords = {}, rowFields = {}) => ({
  row: {id,w,l,h,quantity:1,allowRotation:false,orientationMode:'upright',stackable:true,...rowFields},
  placement: {id:id + ':1',rowId:id,palletId:'P1',x:85,y:85,z:0,w,l,h,face:'upright',rotated:false,...coords}
});
const target = (positionId, rotation=0, rotationPermission='allowed') => ({
  target:{palletId:'P1',positionId,rotation,rotationPermission}
});
const plan = (n, parts, extra={}) => ({
  scenarioId:idOf(n), profileId:'a330f-curved-v36',profileRevision:1,mode:'standard',
  pallets:[{id:'P1',mirrored:false}], rows:parts.map(p=>p.row), placements:parts.map(p=>p.placement),
  unplaced:[],held:[],...extra
});
const check = (checkId,status,margin) => ({checkId,status,...(margin===undefined?{}:{margin})});
const special = (assertion) => ({assertion});
const tc = (n, parts, expected, extra={}) => ({id:idOf(n),title:titles[n-1],input:plan(n,parts,extra),expected});
const tiny = () => cargo();
const nearRoof = h => cargo('A',1000,1000,h);
const orientBox = () => cargo('A',850,850,2000);
const lower = (id,x,w,stackable=true) => cargo(id,w,100,100,{x},{stackable});
const top = (id='C',w=200,z=100) => cargo(id,w,100,100,{z});
const fullTwo = () => [tiny(),top('B',100)];
const unknownLower = tiny();
delete unknownLower.row.stackable;
const badDimensions = tiny();
badDimensions.placement.w += 3;
const missing = tiny();
missing.row.quantity=2;

export const presets = [
  tc(1,[cargo('A',2268.4,3005,100)],[check('C03','PASS',0),special('fourEdges')]),
  tc(2,[nearRoof(2435)],[check('C07','PASS',0.62)]),
  tc(3,[nearRoof(2436)],[check('C07','FAIL',-0.38)]),
  tc(4,[orientBox()],[check('C07','PASS',436),special('right436')],target('ABR')),
  tc(5,[orientBox()],[special('leftFailure')],target('ABL')),
  tc(6,[orientBox()],[special('rotatedLeft')],target('ABL',180,'hypothetical')),
  tc(7,[orientBox()],[special('actualAircraftUnknown')],target('RR')),
  tc(8,[cargo('A',100,100,100,{x:84})],[check('C03','FAIL',-1)]),
  tc(9,[tiny(),cargo('B',100,100,100,{x:84,z:100})],[check('C03','FAIL',-1)]),
  tc(10,[tiny(),cargo('B',100,100,100,{x:185})],[check('C04','PASS')]),
  tc(11,[tiny(),cargo('B',100,100,100,{x:184})],[check('C04','FAIL')]),
  tc(12,[cargo('A',100,100,100,{z:2})],[check('C05','FAIL')]),
  tc(13,fullTwo(),[check('C05','PASS')]),
  tc(14,[...fullTwo(),top('C',100,200)],[check('C05','PASS')]),
  tc(15,[lower('A',85,100),lower('B',185,100),top()],[check('C05','PASS')]),
  tc(16,[lower('A',85,95),lower('B',190,95),top()],[check('C05','FAIL')]),
  // 120+80 mm of raw support width but 20 mm is shared: only 180/200 mm supported.
  tc(17,[lower('A',85,120),lower('B',185,80),top()],[check('C05','FAIL'),special('union90')]),
  tc(18,[lower('A',85,100,false),top('B',100)],[check('C05','FAIL')]),
  tc(19,[unknownLower,top('B',100)],[check('C05','UNKNOWN')]),
  tc(20,[cargo('A',90,110,120,{w:110,l:90,rotated:true})],[check('C02','FAIL')]),
  tc(21,[cargo('A',90,110,120,{w:120,h:90,face:'side-width'})],[check('C02','FAIL')]),
  tc(22,[badDimensions],[check('C01','FAIL')]),
  tc(23,[tiny()],[check('C01','FAIL')],{placements:[tiny().placement,{...tiny().placement,x:285}]}),
  tc(24,[missing],[check('C01','FAIL')]),
  tc(25,[missing],[check('C01','PASS'),special('partial')],{unplaced:[{id:'A:2',rowId:'A'}]}),
  tc(26,[],[special('empty')]),
  tc(27,[cargo('A',100,100,100,{x:NaN})],[check('C01','FAIL'),special('invalidNumbers')]),
  tc(28,[tiny()],[special('interiorMinimum')]),
  tc(29,[tiny()],[special('stepContact')]),
  tc(30,[orientBox()],[special('allSbs')],target('ABR')),
  tc(31,[orientBox()],[special('doubleRotation')],target('ABL',180,'hypothetical')),
  tc(32,[orientBox()],[special('rotationUnknown')],target('ABL',180,'unknown')),
  tc(33,[tiny()],[special('hashMismatch')],{profileHash:'0000000000000000000000000000000000000000000000000000000000000000'}),
  tc(34,[tiny()],[special('stale')]),
  tc(35,[tiny()],[special('historical')],{historical:true,profileId:'missing-historical-profile',profileRevision:88}),
  tc(36,[tiny()],[special('unitRoundTrip')]),
  tc(37,[tiny()],[special('datum')]),
  tc(38,[orientBox()],[special('longTransfer')],{mode:'long',...target('ABR')}),
  tc(39,[nearRoof(2435)],[check('C07','PASS',0.62),special('inactiveBuffer')]),
  tc(40,[tiny()],[check('C10','UNKNOWN'),special('operational')],target('ABR'))
];

export const makePlan = (parts,extra={}) => plan(0,parts,extra);
export const makeCargo = cargo;
export const sbsGroups = ['AB','BC','CE','EF','FH','HJ','JK','KM','MP'];
