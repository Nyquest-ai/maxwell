'use strict';

// Fix all spelling (1.4). Electron can suggest words under the pointer, but
// its whole-word lookup returns nothing with the Windows spell checker. Keep
// this pass local and conservative since the user applies it in one click.
const spelling=(()=>{
  // Use explicit matches for short words and irregular spellings. A single
  // swapped letter can easily change one valid word into another ("form", "from").
  const common={
    about:'abot abotu abuot', above:'abvoe', absence:'absense', absolutely:'absolutly absoulutely',
    acceptable:'acceptible', accidentally:'accidently', accommodate:'acomodate', acquire:'aquire',
    address:'adres', again:'agian', already:'alrady', always:'alwayz', analysis:'analisis', and:'adn annd adnd',
    answer:'anser', anything:'anyting', apparently:'apparantly aparentely', apply:'aply',
    appreciate:'appriciate', argument:'arguement', assistant:'assitant', available:'availible avaiable',
    back:'bakc bcak', basically:'basicly', beautiful:'beutiful', because:'becouse becase becaus', become:'becme',
    before:'befor', believe:'belive beleave', both:'boht', brown:'borwn brwon', build:'buid bild biuld',
    business:'buisiness', calendar:'calender', category:'catagory', change:'chage', check:'chek cehck chekc',
    choose:'chosse', colleague:'collegue', complete:'complet', computer:'computor', consistent:'consistant',
    convenient:'convienent', correct:'correkt', correctly:'correctley', could:'coud coudl', create:'creat',
    definitely:'definately definatly definitly definetly definetely', definition:'defintion defination',
    dependency:'dependancy', description:'discription', development:'developement', different:'diffrent',
    disappear:'dissapear', document:'docment', does:'doese doees', doing:'doign', done:'doen',
    download:'dowload', each:'eahc', easy:'esay', either:'eather', email:'emial', environment:'enviroment',
    error:'eror errror', example:'exmple exemple', excellent:'excellant', existence:'existance',
    experience:'experiance', explanation:'explaination', file:'fiel flie', files:'fiels', final:'finall',
    find:'fidn', fine:'fien', first:'frist firts', fix:'fxi', forward:'foward', from:'fom frmo',
    function:'funtion', good:'goood', grammar:'grammer', great:'graet', happened:'happend',
    happening:'happending', have:'hve hvae', hello:'helo helllo heloo hellow hlelo', help:'hlep hepl',
    here:'heer', home:'hoem', how:'hwo', immediately:'immediatly', important:'importent',
    independent:'independant', information:'infomation informtion', instead:'insted', interesting:'intresting',
    into:'inot', issue:'isue', jumps:'jmups', just:'jsut', know:'knwo', language:'languge', lazy:'lazi',
    library:'libary', like:'liek', maintenance:'maintainance maintenence', make:'mkae maek', many:'mnay',
    meeting:'meating', message:'messge messege messeage', messages:'messeges', misspell:'mispel',
    misspelled:'mispeled misspeld', misspelling:'mispeling', misspellings:'mispelings', mistake:'misteak misake',
    mistakes:'misteaks misakes', more:'mroe', necessary:'neccesary nessecary', need:'neeed', new:'nwe',
    next:'nxet', noticeable:'noticable', now:'nwo', number:'numbr', occurrence:'occurrance', often:'offten',
    only:'onyl', open:'oepn', other:'otehr', over:'oevr ovver', paragraph:'paragrah', people:'peple',
    piece:'peice', please:'plese pleese pleace plase', probably:'probly propably', problem:'problm problum',
    project:'projet', publicly:'publically', queue:'queu', quick:'quik qucik qwick quikc qiuck',
    quickly:'quikly', receive:'receve', recommend:'reccomend', reference:'refrence', relevant:'relevent',
    remember:'rember', repository:'repositry', request:'requst', response:'responce', right:'rigth', run:'rnu',
    said:'siad', same:'smae', schedule:'shedule', security:'securty', send:'sedn',
    sentence:'sentance sentnce sentenc', sentences:'sentances sentnces', separate:'seperate',
    separately:'seperately', server:'servr', should:'shoud shuld', show:'shwo', similar:'similiar',
    sincerely:'sincerly', software:'sofware', some:'soem', something:'somthing', spell:'spel',
    spelling:'speeling spellig spellin spelin', still:'stil', surprise:'suprise', system:'systm',
    test:'tset tesst', text:'txet', thank:'thnak', that:'taht tht', the:'teh hte thhe tehh tthe', their:'thier',
    them:'tehm', then:'tehn', there:'tehre', these:'tehse', they:'tehy thye', thing:'thign', think:'thnik tihnk',
    this:'thsi tihs htis ths', those:'tohse', through:'throug', time:'tiem', today:'todya',
    together:'togther togeather', tomorrow:'tommorow', type:'tpye', understand:'understnd',
    unfortunately:'unfortunatly', until:'untill', update:'updat', use:'ues', using:'useing', variable:'varible',
    very:'vrey', want:'wnat', was:'wsa', weird:'wierd', what:'waht whta', when:'wehn', where:'wher',
    whether:'wheather', which:'wich whcih', while:'whlie', will:'wll', with:'wiht wtih wih', word:'wrod',
    words:'wrods wrds', work:'wrok', world:'wrld wrold worl wolrd wordl', would:'woud woudl',
    write:'wirte writte', wrong:'worng', you:'yuo yoiu', your:'yuor yor'
  };
  // Include short valid forms like "chose" so they stay distinct from "choose".
  const words=new Set(`
    ability abstract accept access according account accurate accurately achieve achievement across action
    activity actual actually addition additional addresses administration advantage advice affect against agent
    allow alternative amazing amount another anywhere appear application applications approach archive arguments
    around arrangement article articles attach attachment attention audience author automatic automatically
    average background backup balance beginning behavior behaviour better between birthday border branch broken
    browser building button buttons camera cancel cannot challenge changes changing character characters
    checking choice chose client closing collection coming command comment comments commit common communication
    company compare comparison compatibility compile component components composer concept condition
    configuration confirmation connect connected connection consider content context continue control
    conversation correction corrections country couple course covered created creating creative current
    currently database debounce decide decision default delete delivery dependencies describe design desktop
    details determine developer dialog dictionary difficult direction directory disabled discussion display
    documentation documents double during editing editor effort element embarrass enable enabled engine enough
    ensure entire errors especially everyone everything exactly execution existing expected explain export
    extension external favorite favourite feature features feedback figure filter finish finished folder
    following format formatting friend friends future general generate getting giving graphic handling happen
    height history however ignore images immediate implementation import include including incorrect increase
    industry inside install installed installing instruction instructions interface international internet
    interval jumped keyboard knowledge latest learning length letter letters likely little location looking
    machine making management manager markdown maximum measure members memory method meting minimum missing
    mobile models module moment morning mostly movement multiple natural needed network nothing notifications
    object obvious occasion occurred offline online operation option options organization original output
    package paragraphs parameter parameters particular password pattern performance permission personal picture
    pictures platform position possible practical prepare present preview previous problems process production
    profile program projects prompt property proposal provider public purpose quality question questions reading
    really received receives receiving recent recommendation related release remove render repeat replace
    replacement report research resource result results return review running sample screen
    search second section select selected selection sending service settings several shortcut simple solution
    sometimes source spaced special specific spelled standard starting statement status stopped storage string
    structure success successful suggestion suggestions summary support switch technical technology template
    terminal testing thanks themselves though training translation typing unable updated updates upload useful
    usually version videos visible website welcome window windows within without working workspace writing
    written yesterday
  `.trim().split(/\s+/));
  for(const word of Object.keys(common))words.add(word);

  // Only keep a correction if the typo has one match and isn't itself a word.
  const corrections=new Map();
  function add(typo,word){
    if(words.has(typo))return;
    if(!corrections.has(typo))corrections.set(typo,word);
    else if(corrections.get(typo)!==word)corrections.set(typo,null);
  }
  for(const word of words){
    if(common[word])for(const typo of common[word].split(' '))add(typo,word);
    if(word.length<6)continue;
    // Also recognise swapped neighbours, an extra copy of a letter or
    // a missing half of a double letter in longer words.
    for(let i=0;i<word.length;i++){
      const before=word.slice(0,i), after=word.slice(i+1);
      add(before+word[i]+word[i]+after,word);
      if(!after)continue;
      if(word[i]===after[0])add(before+after,word);
      else add(before+after[0]+word[i]+after.slice(1),word);
    }
  }

  // Skip code, link destinations, paths, addresses, commands and identifiers.
  // Unicode boundaries keep English-looking fragments of other words intact.
  const literal=/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|``[^\n]*?``|`[^`\n]*`?|\]\([^\n)]*\)?|(?:https?:\/\/|www\.)\S+/;
  const plainWord=/(?<![\p{L}\p{M}\p{N}_@#$.+%\/\\-])([a-z]+)(?![\p{L}\p{M}\p{N}_@+%\/\\-]|\.[\p{L}\p{N}])/u;
  const tokens=new RegExp(literal.source+'|'+plainWord.source,'giu');
  function fix(text,start=0,end=start){
    let count=0, nextStart=start, nextEnd=end;
    const result=text.replace(tokens,(match,word,at)=>{
      if(!word||!/^([a-z]+|[A-Z][a-z]+|[A-Z]+)$/.test(word))return match;
      const corrected=corrections.get(word.toLowerCase());
      if(!corrected)return match;
      count++;
      // Textarea positions count UTF-16 units, just like replace's offset.
      const shift=pos=>pos>=at+word.length?corrected.length-word.length:
        pos>at?Math.min(0,at+corrected.length-pos):0;
      nextStart+=shift(start);
      nextEnd+=shift(end);
      if(word===word.toUpperCase())return corrected.toUpperCase();
      if(word[0]===word[0].toUpperCase())return corrected[0].toUpperCase()+corrected.slice(1);
      return corrected;
    });
    return {text:result,count,start:nextStart,end:nextEnd};
  }
  return {fix};
})();
if(typeof module!=='undefined')module.exports=spelling;
