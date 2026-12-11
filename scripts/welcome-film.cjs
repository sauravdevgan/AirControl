// Original, deterministic product illustration. Used only to author the welcome
// film, never as camera input, recognition data or a live application preview.
module.exports = function drawWelcomeFilm(canvas, progress) {
  const c = canvas.getContext('2d');
  const W = 1280, H = 800;
  canvas.width = W; canvas.height = H;
  const ink = '#252830', blue = '#527DAF', muted = '#8B919A';
  const clamp = x => Math.max(0, Math.min(1,x));
  const ease = x => { x=clamp(x); return x*x*(3-2*x); };
  const chapter = Math.min(3,Math.floor(progress*4));
  const t = clamp(progress*4-chapter);
  const rect = (x,y,w,h,r,fill,stroke) => { c.beginPath();c.roundRect(x,y,w,h,r);if(fill){c.fillStyle=fill;c.fill();}if(stroke){c.strokeStyle=stroke;c.lineWidth=1;c.stroke();} };
  const text = (s,x,y,size=14,color=ink,weight=400) => {c.fillStyle=color;c.font=`${weight} ${size}px "Inter Variable", Arial, sans-serif`;c.fillText(s,x,y);};
  const line = (x,y,x2,y2,color='#DFE4EA',width=1) => {c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);c.strokeStyle=color;c.lineWidth=width;c.stroke();};
  const dot = (x,y,r,color) => {c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill();};
  c.fillStyle='#F7F7F5';c.fillRect(0,0,W,H);

  // Quiet construction lines, anchored to the device rather than decorative UI.
  c.save();c.globalAlpha=.55;
  for(let x=80;x<W;x+=40) for(let y=100;y<730;y+=40) dot(x,y,.7,'#CED5DB');
  c.restore();
  c.save();c.shadowColor='rgba(37,40,48,.13)';c.shadowBlur=40;c.shadowOffsetY=20;
  rect(453,152,699,447,22,'#D9DEE3');c.restore();
  const metal=c.createLinearGradient(0,152,0,600);metal.addColorStop(0,'#FDFEFE');metal.addColorStop(1,'#D7DDE3');
  rect(453,152,699,447,22,metal,'#B9C2CB');
  rect(463,162,679,427,15,'#EDF0F3','#CBD2D9');
  rect(475,182,655,390,6,'#FFFFFF');
  dot(802,172,2.5,'#94A0AA');

  // A genuine illustrated screen, deliberately free of fake tracking statistics.
  c.save();c.beginPath();c.rect(475,182,655,390);c.clip();
  c.fillStyle='#FFFFFF';c.fillRect(475,182,655,390);
  for(let i=0;i<3;i++) dot(490+i*11,195,2.5,'#D1D7DC');
  text(['Air Mouse','The reading room','A closer look','Presentation mode'][chapter],743,200,9,muted,500);
  line(475,211,1130,211,'#EEF0F2');
  if(chapter===0) {
    rect(475,212,125,360,0,'#F8F9FA');
    text('WORKSPACE',490,242,8,muted,600);
    ['Overview','Air Mouse','Reading','Presentations'].forEach((s,i)=>{if(i===1)rect(485,274,105,25,5,'#EDF3F9');text(s,499,264+i*27,10,i===1?blue:muted,500);});
    text('A natural connection.',626,252,21,ink,500);
    text('Point. Pinch. Make your next move.',626,277,11,muted);
    rect(626,303,476,205,10,'#F7F9FB','#E7ECF1');
    for(let i=0;i<4;i++) {rect(647,328+i*38,20,20,5,i===2&&t>.65?'#527DAF':'#E7EDF3');rect(680,332+i*38,170+i%2*70,5,2,'#DCE3EA');rect(680,343+i*38,105,3,1,'#E8EDF1');}
    const u=ease(t/.7), x=680+u*310, y=452-u*46;
    if(t>.65) {c.globalAlpha=(1-ease((t-.65)/.35))*.65;c.beginPath();c.arc(x,y,15+ease((t-.65)/.35)*38,0,Math.PI*2);c.strokeStyle=blue;c.lineWidth=2;c.stroke();c.globalAlpha=1;}
    c.save();c.translate(x,y);c.beginPath();c.moveTo(0,0);c.lineTo(0,25);c.lineTo(7,19);c.lineTo(13,31);c.lineTo(18,28);c.lineTo(12,17);c.lineTo(22,16);c.closePath();c.fillStyle=blue;c.fill();c.strokeStyle='white';c.lineWidth=2;c.stroke();c.restore();
    text('Move with intention.',650,548,10,muted);
  } else if(chapter===1 || chapter===2) {
    c.fillStyle='#F5F2EA';c.fillRect(475,212,655,360);
    const zoom=chapter===2?1+ease((t-.2)/.7)*.55:1;
    c.save();c.translate(802,390);c.scale(zoom,zoom);
    c.shadowColor='rgba(70,60,40,.14)';c.shadowBlur=18;c.shadowOffsetY=9;
    rect(-229,-135,458,276,3,'#E4DED1');c.shadowColor='transparent';
    rect(-224,-138,224,274,2,'#FFFEFA');rect(0,-138,224,274,2,'#FFFEFA');
    const page=(left,n)=> {
      text(n===1?'THE ART OF':n===2?'SMALL':'A NEW',left+24,-100,9,muted,500);
      text(n===1?'paying attention.':n===2?'movements.':'perspective.',left+24,-79,17,'#44433E',500);
      for(let i=0;i<13;i++) rect(left+24,-52+i*11,145+(i%3)*9,2,1,i%5===0?'#D1CEC5':'#E1DED5');
      text(String(n).padStart(2,'0'),left+102,118,9,'#A29F96');
    };
    page(-224,1);page(0,2);
    const spine=c.createLinearGradient(-12,0,12,0);spine.addColorStop(0,'rgba(75,61,36,0)');spine.addColorStop(.5,'rgba(75,61,36,.13)');spine.addColorStop(1,'rgba(75,61,36,0)');c.fillStyle=spine;c.fillRect(-12,-138,24,274);
    if(chapter===1) {
      const f=ease((t-.18)/.65), edge=224*Math.cos(f*Math.PI), bend=36*Math.sin(f*Math.PI);
      c.save();c.beginPath();c.moveTo(0,-138);c.bezierCurveTo(edge*.5,-138-bend,edge,-138-bend,edge,-138);c.lineTo(edge,136);c.bezierCurveTo(edge*.5,136-bend,edge*.25,136,0,136);c.closePath();
      c.shadowColor='rgba(66,55,32,.17)';c.shadowBlur=15*Math.sin(f*Math.PI);c.shadowOffsetX=-8;c.fillStyle='#FFFEFA';c.fill();c.shadowColor='transparent';c.clip();
      c.save();c.scale(edge/224,1);page(0,f<.5?2:3);c.restore();c.restore();
      if(f>.96) {rect(-224,-138,224,274,2,'#FFFEFA');page(-224,3);}
    }
    c.restore();
  } else {
    rect(475,212,655,360,0,'#F6F8FA');
    const slide=t<.48?1:2, move=t>.38&&t<.58?Math.sin((t-.38)/.2*Math.PI)*8:0;
    rect(510+move,237,510,266,4,'#FFFFFF','#E3E7EC');
    text(String(slide).padStart(2,'0'),535+move,272,10,blue,500);
    text(slide===1?'Ideas, uninterrupted.':'Make room for possibility.',543+move,332,27,ink,500);
    text('Stay with your audience. Let your hands do the navigating.',543+move,363,11,muted);
    for(let i=0;i<4;i++)rect(543+move+i*99,400,75,48,4,['#EDF3F9','#E5EDF5','#D8E5F1','#C9DCEA'][i]);
    rect(1040,237,65,266,6,'#EEF1F5');
    for(let i=0;i<3;i++){rect(1047,248+i*67,51,49,3,'#FFFFFF',i===slide-1?'#527DAF':'#E2E7EC');text('0'+(i+1),1064,277+i*67,10,muted);}
    text('Previous',531,539,10,muted);text('Next slide',953,539,10,blue,500);
  }
  c.restore();

  // Aluminum base, shallow perspective and a soft contact shadow.
  c.save();c.shadowColor='rgba(37,40,48,.10)';c.shadowBlur=24;c.shadowOffsetY=15;
  c.beginPath();c.moveTo(454,593);c.lineTo(1152,593);c.lineTo(1232,656);c.quadraticCurveTo(1238,664,1219,667);c.lineTo(381,667);c.quadraticCurveTo(365,664,373,655);c.closePath();
  const base=c.createLinearGradient(0,590,0,670);base.addColorStop(0,'#E6EBEF');base.addColorStop(1,'#F9FAFB');c.fillStyle=base;c.fill();c.strokeStyle='#C3CCD4';c.stroke();c.restore();
  for(let row=0;row<3;row++)for(let col=0;col<15;col++){rect(481+col*42-row*3,604+row*10,34,6,1.5,'#C8D1DA');}
  rect(718,641,168,17,5,'#E4E9EE','#CDD5DD');
  line(386,668,1215,668,'#AEBBC7',2);

  // Sculptural hand illustration with the same 21-landmark topology as the app.
  const open=[[122,250],[86,211],[58,180],[37,146],[21,115],[83,153],[77,111],[74,70],[73,35],[119,143],[119,91],[118,47],[117,13],[151,150],[156,105],[160,66],[161,34],[181,166],[193,131],[203,101],[210,72]];
  const point=open.map(p=>[...p]);
  for(const base of [9,13,17]){point[base+1]=[open[base][0]+8,176];point[base+2]=[open[base][0]+1,197];point[base+3]=[open[base][0]-8,181];}
  const bud=open.map((p,i)=> i===0?p:[122+(p[0]-122)*.5,161+(p[1]-161)*.25]);
  let shape=point, tx=115,ty=238, scale=1.25;
  if(chapter===0){const pinch=ease((t-.55)/.16)*(1-ease((t-.83)/.17));shape=point.map(p=>[...p]);shape[4]=[21+(73-21)*pinch,115+(70-115)*pinch];shape[8]=[73,35+35*pinch];ty-=ease(t)*35;}
  if(chapter===1){shape=open.map(p=>[...p]);const sweep=Math.sin(ease(t)*Math.PI);tx-=sweep*42;for(const b of [17]){shape[b+1]=[188,183];shape[b+2]=[184,200];shape[b+3]=[176,187];}}
  if(chapter===2){const bloom=ease((t-.12)/.74);shape=open.map((p,i)=>[bud[i][0]+(p[0]-bud[i][0])*bloom,bud[i][1]+(p[1]-bud[i][1])*bloom]);}
  if(chapter===3){shape=open;tx+=ease((t-.1)/.7)*55;}
  c.save();c.translate(tx,ty);c.scale(scale,scale);
  const bones=[[0,1,2,3,4],[0,5,6,7,8],[0,9,10,11,12],[0,13,14,15,16],[0,17,18,19,20]];
  const strokeHand=(width,color)=>{c.strokeStyle=color;c.lineWidth=width;c.lineCap='round';c.lineJoin='round';for(const group of bones){c.beginPath();group.forEach((n,i)=>{const p=shape[n];i?c.lineTo(...p):c.moveTo(...p);});c.stroke();}};
  c.shadowColor='rgba(69,87,105,.12)';c.shadowBlur=24;c.shadowOffsetY=12;strokeHand(29,'#C8D3DD');c.shadowColor='transparent';strokeHand(25,'#FDFEFE');
  c.beginPath();[0,1,5,9,13,17].forEach((n,i)=>i?c.lineTo(...shape[n]):c.moveTo(...shape[n]));c.closePath();c.fillStyle='#F8FAFC';c.fill();
  for(const group of bones)for(let i=1;i<group.length;i++)line(...shape[group[i-1]],...shape[group[i]],'#92ADC9',1.5);
  for(const [a,b] of [[5,9],[9,13],[13,17]])line(...shape[a],...shape[b],'#92ADC9',1.5);
  for(const [x,y]of shape){dot(x,y,4,'#F8FAFC');dot(x,y,2.5,blue);}
  c.restore();
  // Dotted relationship, never a claim that this is a live detection feed.
  c.save();c.setLineDash([3,7]);line(377,445,448,399,'#B3C5D7',1.5);c.restore();
  text('YOUR HAND',142,668,10,muted,500);text('YOUR WORKSPACE',733,716,10,muted,500);
};
