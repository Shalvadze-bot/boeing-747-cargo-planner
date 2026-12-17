import {DEFAULT_CONFIG,PMC} from '../../src/pmc-engine.mjs';

// These are deliberately synthetic manifests, clearances and limits.
// No customer identifiers, private records or operational defaults.
const colors=['#ad8af6','#fea55f','#58aafa','#63d3a9','#fac659','#fa8191'];
function row(id,destination,quantity,weight,width=110,length=240,height=70,awb='AWB-'+id){
  return {id,awb,destination,quantity,weight,width,length,height,awbPieces:quantity,
    name:awb+' · '+destination,stackable:false,allowRotation:false,orientationMode:'upright',
    color:colors[(id.charCodeAt(0)-65)%colors.length]};
}
const limit=(netKg,volumeM3,grossKg)=>({limits:{netKg,volumeM3,grossKg},
  tareKg:120,auxiliaryKg:0,epsKg:0});
export function lowerExample(id='L05'){
  return {id,profileId:'TEST-PMC-LOW',configuration:'TEST-ONE-LAYOUT',
    limit:{grossKg:1500,volumeM3:8},path:{widthCm:250,lengthCm:320,heightCm:130},
    insetsCm:{left:5,right:5,front:7,back:7},
    contourCm:[[0,90],[30,120],[210,120],[PMC.width,90]]};
}
export const sampleNames=[
  ['destinasyon','Destinasyona göre gruplama'],
  ['tek-awb','Bir AWB, iki palet'],
  ['yetersiz','Tek palet sınırı'],
  ['kapasite','Hangi AWB bekleyebilir?'],
  ['iki-awb','İki AWB bekletme'],
  ['yeniden','Uçağa göre yeniden paletleme'],
  ['konum','Konum başına brüt sınırı'],
  ['iki-guverte','İki güverte'],
  ['iki-durak','İki durak'],
  ['destek','Yön ve istif'],
  ['karma','Destinasyonları birleştirme'],
];
export function scenario(key){
  let rows=['IST','FRA','IST','FRA'].map((s,i)=>row('ABCD'[i],s,1,250));
  let options={allowMixedDestinations:true,flight:limit(1000,8,1240)};
  const config={...DEFAULT_CONFIG};
  let note='';
  switch(key){
    case 'destinasyon':
      note='Dört AWB sırayla IST ve FRA’ya gidiyor. İki destinasyonu aynı palete koyma izni var. Motor kapasite kaybı olmadan gruplamayı deniyor.';
      break;
    case 'tek-awb':
    case 'yetersiz':
      rows=[row('A','IST',2,1510,160,245,185)];
      config.maxPallets=key==='yetersiz'?1:2;
      options={flight:limit(3020,15,3260)};
      note='İki büyük kasa tek bir AWB’ye ait. Bir palete yalnız bir kasa sığıyor. AWB aynı uçuşta iki palete ayrılabilir.';
      break;
    case 'kapasite':
      rows=[row('A','IST',4,200,100,120,90),row('B','FRA',2,475,100,240,110),row('C','DXB',1,820,200,270,105)];
      config.maxPallets=2;
      options={flight:limit(1800,11,2050)};
      note='Üç AWB’nin neti 2.570 kg. Örnek uçuşa 1.800 kg sığıyor. Taşınan ağırlık, hacim ve parça sayısını karşılaştırın.';
      break;
    case 'iki-awb':
      options={flight:limit(500,4,740)};
      note='Dört bağımsız AWB var. Net yük sınırı ikisini almaya yetiyor. Hiçbir seçenek otomatik uygulanmaz.';
      break;
    case 'yeniden':
      rows=[row('A','IST',2,420,100,235,65)];
      options={flight:{...limit(900,6,1100),available:['JKL','JKR']}};
      note='İki kasa tek palete sığıyor. Bu örnekte yalnız sağ ve sol konum açık. Tek taraflı yük şematik denge sınırını aştığında motor iki paleti de deniyor.';
      break;
    case 'konum':{
      rows=[row('A','IST',4,400,80,105,60)];
      const available=['JKL','JKR','KML','KMR'];
      const positions=available.map(id=>({id,limit:{grossKg:650}}));
      options={flight:{...limit(1600,6,2080),available,positions}};
      note='Dört kutu tek PMC’ye sığıyor. Bu denemede her konumun brüt sınırı 650 kg. Motor, 120 kg darayı da sayarak aynı AWB’yi dört PMC’ye yayıyor.';
      break;
    }
    case 'iki-guverte':
      rows=[row('A','IST',2,600,160,245,185),row('B','IST',1,350,190,230,70,'AWB-A')];
      rows.forEach(x=>x.awbPieces=3);
      options={flight:{...limit(1550,18,1910),available:['JKL','JKR','L05'],positions:[lowerExample()],
        decks:{main:{grossKg:1450},lower:{grossKg:500}}}};
      note='Üç parça aynı AWB’ye ait. Alt güverte konturu ve kapı açıklıkları yalnızca bu deneme için üretilmiştir. Gerçek alt güverte verileri bekleniyor.';
      break;
    case 'iki-durak':{
      rows=['FRA','IST','FRA','IST'].map((s,i)=>row('ABCD'[i],s,1,500,165,245,85));
      const available=['FHL','FHR','KML','KMR'];
      const positions=available.map((id,i)=>({id,access:{door:'TEST',rank:i<2?1:2,
        blockedBy:i>=2?[available[i-2]]:[]}}));
      options={stops:['IST','FRA'],flight:{...limit(2000,15,2480),available,positions}};
      note='Örnek rotada önce IST, sonra FRA var. Kapı erişim sırası örneğe ait. Her boşaltmadan sonra kalan uçuş etabı tekrar denetlenir.';
      break;
    }
    case 'destek':
      rows=[{...row('A','IST',2,260,65,90,180),orientationMode:'all',allowRotation:true,stackable:true},
        {...row('B','IST',7,35,60,75,35),allowRotation:true}];
      config.maxPallets=1;
      options={};
      note='Yalnız palet denemesi. Mor kasaların yönü serbest. Turuncu kutuların üstüne yük konulamaz. Ambalaj dayanımı bilinmiyor.';
      break;
    case 'karma':
      rows=[row('A','IST',1,260),row('B','FRA',1,260)];
      config.maxPallets=1;
      options={allowMixedDestinations:true};
      note='Yalnız palet denemesi. Tek PMC kullanılabiliyor ve farklı destinasyonların birlikte taşınmasına bu örnekte izin var.';
      break;
    default:throw new Error('Bilinmeyen örnek');
  }
  return {key,rows,config,options,note};
}
