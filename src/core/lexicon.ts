import { fold } from './normalize.js';

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean).map(fold));

/**
 * Nickname groups. Every name in a group is treated as a form of the same given name.
 * Over inclusive on purpose: a roster hit on a nickname is still tied to the roster person.
 */
const NICKNAME_GROUPS: string[] = [
  'robert rob robbie bob bobby bert',
  'william will willy billy bill liam',
  'richard rick ricky dick rich richie',
  'james jim jimmy jamie jimbo',
  'john johnny jack jon',
  'thomas tom tommy thom',
  'charles charlie chuck chas',
  'christopher chris kit',
  'daniel dan danny',
  'matthew matt',
  'anthony tony',
  'joseph joe joey',
  'michael mike mikey mick',
  'nicholas nick nicky nico',
  'stephen steven steve stevie',
  'edward ed eddie ted teddy ned',
  'benjamin ben benny benji',
  'samuel sam sammy',
  'alexander alex al xander sandy',
  'andrew andy drew',
  'gregory greg',
  'jeffrey jeff geoff',
  'kenneth ken kenny',
  'timothy tim timmy',
  'ronald ron ronnie',
  'donald don donnie',
  'lawrence larry laurence',
  'albert al bert',
  'frederick fred freddie fritz',
  'theodore ted teddy theo',
  'walter walt wally',
  'raymond ray',
  'harold harry hal',
  'henry hank harry',
  'peter pete',
  'patrick pat paddy',
  'philip phillip phil',
  'douglas doug',
  'jonathan jon jonny',
  'zachary zach zack',
  'nathaniel nate nathan',
  'elizabeth liz lizzie beth betty eliza libby betsy lisa',
  'katherine catherine kathryn kate katie kathy kat cathy kitty',
  'margaret maggie meg peggy marge margie greta',
  'patricia pat patty trish tricia',
  'jennifer jen jenny jenn',
  'jessica jess jessie',
  'susan sue susie suzy',
  'deborah debra deb debbie',
  'barbara barb barbie babs',
  'rebecca becky becca',
  'christine christina chris christy tina',
  'victoria vicky vicki tori',
  'stephanie steph stephie',
  'samantha sam sammy',
  'alexandra alex sandra sandy lexi',
  'abigail abby gail',
  'dorothy dot dottie dolly',
  'virginia ginny ginger',
  'cynthia cindy',
  'pamela pam',
  'kimberly kim kimmy',
  'michelle shelly',
  'nancy nan nan',
  'angela angie',
  'theresa teresa terry tess tessa',
  'josephine josie jo',
  'eleanor ellie nell nellie',
  'madeline madeleine maddie madison',
  'jacqueline jackie jacquie',
  'ignacio nacho nacio',
  'sigrid sig siggy',
  'wilhelmina willa mina minnie',
  'tadeusz tad tadek',
  'casimir cas',
  'francisco paco pancho frank',
  'guillermo memo',
  'alejandro alex alejo',
  'eduardo lalo',
  'enrique quique',
  'dolores lola lolita',
  'priscilla cilla',
  'bernadette bernie',
  'leonard len lenny leo',
  'bartholomew bart',
  'marguerite margo',
  'lorraine lorrie',
  'imogen immy',
];

const nickMap = new Map<string, Set<string>>();
for (const line of NICKNAME_GROUPS) {
  const names = line.split(' ').map(fold);
  for (const n of names) {
    let s = nickMap.get(n);
    if (!s) nickMap.set(n, (s = new Set()));
    for (const o of names) s.add(o);
  }
}

/** All forms of a given name, including itself. */
export function givenNameForms(name: string): Set<string> {
  const f = fold(name);
  return new Set([f, ...(nickMap.get(f) ?? [])]);
}

const FIRST_NAMES_RAW = `
james john robert michael william david richard joseph thomas charles christopher daniel matthew anthony mark donald steven paul andrew
joshua kenneth kevin brian george timothy ronald edward jason jeffrey ryan jacob gary nicholas eric jonathan stephen larry justin scott
brandon benjamin samuel gregory alexander frank patrick raymond jack dennis jerry tyler aaron jose adam nathan henry douglas zachary
peter kyle noah ethan jeremy walter christian keith roger terry austin sean gerald carl harold dylan arthur lawrence jordan jesse bryan
billy bruce gabriel joe logan albert willie alan eugene russell vincent philip bobby johnny bradley roy ralph wayne randy howard louis
harry fred juan carlos luis miguel jorge antonio manuel victor hector ricardo eduardo fernando pedro rafael oscar sergio diego marco
mary patricia jennifer linda barbara elizabeth susan jessica sarah karen lisa nancy betty margaret sandra ashley kimberly emily donna
michelle carol amanda dorothy melissa deborah stephanie rebecca sharon laura cynthia kathleen amy angela shirley anna brenda pamela
emma nicole helen samantha katherine christine debra rachel carolyn janet catherine maria heather diane ruth julie olivia joyce
virginia victoria kelly lauren christina joan evelyn judith megan andrea cheryl hannah jacqueline martha gloria teresa ann sara madison
frances kathryn janice jean abigail alice judy sophia grace denise amber doris marilyn danielle beverly isabella theresa diana natalie
brittany charlotte marie kayla alexis lori rosa carmen lucia elena sofia ana isabel monica veronica gabriela adriana claudia patricia
ahmed ali mohammed muhammad omar hassan ibrahim yusuf wei li chen wang lin yang raj priya anil sanjay vikram amit rahul deepak neha pooja
sunita anita sneha ravi arjun vijay suresh ramesh kumar kenji hiro yuki akira sakura min jin soo hyun
linda dale glenn clifford norman leonard stanley marvin herbert leroy ernest melvin clarence ray earl lloyd francis
shawn cody darren derek trevor travis marcus tristan spencer garrett colin ian evan blake chase lance wesley brent craig todd
dawn tammy tracy tina wendy gail connie bonnie lynn robin sheila paula jill leslie holly erin erica jenna kristen kristin krista
meredith allison courtney whitney tiffany crystal vanessa kendra caroline margo margot colleen maureen noreen eileen kathy
`;

const INTL_FIRST_NAMES_RAW = `
aarav arjun vikram sanjay anil sunil deepak amit rahul rohan suresh ramesh manoj vijay ravi kiran naveen srinivas gopal harish mohan prakash ashok vivek nitin
priyanka neha pooja sunita anjali kavita lakshmi meera divya shreya sneha swati rekha geeta deepa aditi isha nisha radha
kenji yuki haruto akira satoshi kazuo naoki daisuke yuko keiko sakura aiko yoko jun hao ming jian lei yan xin ling jing fang minjun jiwoo hyun sung eun jae seung minh linh thanh tuan hung
ivan sergei sergey alexei alexey andrei vladimir boris yuri oleg igor mikhail pavel anya natasha olga irina tatiana galina katya marta jakub piotr krzysztof wojciech marek lukas matej zoltan istvan laszlo bogdan radu vlad ioana mirela
erik anders nils sven henrik magnus olaf bjorn soren freja astrid sigrid greta hans klaus jurgen dieter stefan matthias wolfgang friedrich heidi ursula petra katrin anke jens
luca marco giovanni matteo alessandro giuseppe francesco antonio paolo stefano enrico giulia francesca valentina alessia sofia pierre jean jacques luc henri etienne mathieu claire camille sophie juliette amelie
jorge luis miguel javier diego alejandro fernando ricardo rafael sergio pablo andres lucia carmen rosa isabel marisol pilar gabriela paula daniela joao tiago rui nuno ines catarina
ahmed mohammed muhammad omar khalid hassan ibrahim mustafa tariq samir karim nabil rashid salim faisal amir reza farhad cyrus darius kaveh leila layla noor yasmin mariam amira samira rania dina soraya parisa shirin
mehmet emre murat ahmet elif ayse selin zeynep
chinedu emeka chidi ngozi adaeze ifeanyi tunde kwame kofi kwesi akosua thabo sipho themba nomsa lerato amara abebe tigist mulugeta hadiza fatou ousmane mamadou
dimitri nikos giorgos yannis kostas eleni katerina moshe yossi eitan noa tamar shira yael talia orly miriam
tristan declan fiona siobhan aoife niamh cian eoin ciaran rhys gareth griffith gwen bronwyn callum fergus angus hamish euan isla
`;

const MORE_FIRST_NAMES_RAW = `
efrain konrad leif aiden alec alfred alvin andre andy angelo archie armando barry basil beau ben bennett bernard bert bertram blaine bradley brady brendan brett bruno bryce caleb cameron carlton cecil cedric chad chester claude clayton clifton clint clyde conrad corey cory curtis damon dane danny darnell darrell darryl dave delbert derrick desmond devin dexter dominic donovan doug drew duane dudley duncan dustin dwayne dwight eddie edgar edmund edwin elias elijah elliott ellis elmer emanuel emmett enrique ernesto felix floyd forrest franklin freddie garry gavin geoffrey gerard gideon gilbert gordon graham grayson gregg gus harley harrison harvey hayden hugh hugo irving isaac isaiah jackson jake jamal jamie jared jasper jeff jerome jim jimmy joel jon jonah jules julian julius keenan kelvin kendall kermit kirk kurt lamar lamont landon lars laurence leo leon lester levi lewis liam lincoln lionel lonnie loren lorenzo lowell lucas lucian luke lyle malcolm marcel mario marshall martin maurice maxwell merle micah mitchell monty morris murray nate nathaniel ned neil nelson newton nigel noel norbert oliver orville otis owen perry phillip quentin quincy randall reginald rene reuben rick ricky rob robbie rodney roland ronnie roscoe rudy rufus rupert sal sam sammy sanford saul sebastian seth shane shelby sheldon sidney silas simon stuart sylvester ted teddy terrence thaddeus theo theodore tim tobias toby tom tommy tony troy truman tucker tyrone ulysses vance vernon vince virgil wade wallace warren wendell werner wilbur wilfred willard willis wilson winston woodrow xavier zack zane
aslaug cordelia elisabetta folasade marisela odalys abby addison adela adele adelaide agnes alexandra alexa alicia alison alma alyssa amelia angelica angelina annette annie antoinette arlene audrey ava beatrice beatrix becky bernadette bernice beth bethany betsy bianca blanche bobbie brandi bridget brooke camila candace cara carla carly carrie cassandra cassie cecilia celeste celia chelsea chloe christa ciara claudette clara clarice colette constance cora corinne cristina cecile dana daphne darlene deanna deirdre delia della delores desiree dianne dolores dominique dora doreen dorothea edith edna eleanor elise elisa eliza ella ellen eloise elsa elsie emilia emilie erika esther estelle ethel eunice eva evangeline fay felicia flora florence fran gabrielle genevieve georgia geraldine gina gladys glenda gretchen guadalupe gwendolyn harriet helena henrietta hilary hilda ida imogen ingrid irene irma isabelle jackie jaclyn jade jane janelle janis jasmine jeanette jeanne jenny jessie jo joanna joanne jocelyn josephine julia juliana kara karla kate katie kay keisha kim kirsten kristina krystal lana laurel lena lenore leona leticia lila lillian lily lina lindsay lindsey lois lola loretta lorna lorraine louise lucille lucy luz lydia lynette mabel mackenzie madeline mae mallory mandy marcia margie marguerite marian marianne marjorie marlene marsha matilda maxine melanie melinda mercedes mia michele mildred mindy miranda molly mona muriel myra myrtle nadia nadine nan naomi natalia nell nellie nina nora norma paige pam patrice patsy paulette pauline peggy penelope phoebe phyllis polly priscilla rachael ramona regina renee rhonda rita roberta robyn rochelle rosalie rosalind rosemary rosie roxanne sabrina sadie sally sandy sasha selma serena shari shelley sherri sherry silvia simone skylar sonia sonya stacy stella susanne suzanne sybil sylvia tabitha tamara tanya tara teri terri tess tessa thelma tonya traci trudy valerie vera verna vicki vickie viola vivian wanda wilma winifred winnie yolanda yvette yvonne zelda zoe
alberto alfredo alonso benito bernardo cesar cristian dario emilio esteban eugenio fabian felipe francisco gerardo gilberto guillermo gustavo hernan humberto ignacio israel joaquin jesus julio leandro leonardo mateo mauricio nestor nicolas octavio ramiro ramon raul reynaldo roberto rodrigo rolando ruben salvador santiago teodoro tomas vicente waldo yahir
alejandra amparo araceli beatriz belen blanca carolina catalina concepcion consuelo esperanza estela fernanda flor francisca graciela itzel jimena josefina juana lourdes luisa magdalena marcela margarita marta paloma paola raquel rocio rosario soledad susana ximena yesenia
tamika latoya ebony imani tyrell demetrius deshawn latasha shanice aaliyah minho jihoon seojun soojin yuna hana haruka mei lian xiu yong
aarti aditya ajay akash alok anand ankit arun ashish bhavna chetan dinesh ganesh girish govind hari jatin kamal kartik lalit mahesh manish mukesh nikhil pankaj pradeep rajesh rajiv rohit sachin sameer sandeep sanjeev satish shankar shivani siddharth sudhir tarun uday vinay vinod yash
barnaby alistair alasdair ewan fraser lachlan rory roisin saoirse seamus tadhg orla cormac
avi ari baruch chaim dov eli ephraim gabi hillel ilan itzhak levi menachem mordechai nachum noam shlomo yaakov yitzhak zev rivka chana devorah leah
chinua nnamdi obinna uche tendai kagiso ayodele funmi olu segun bisi folake yetunde amina aisha fatima zainab khadija halima hawa binta mariama safiya rashida
`;
export const FIRST_NAMES: Set<string> = (() => {
  const s = set(FIRST_NAMES_RAW + ' ' + INTL_FIRST_NAMES_RAW + ' ' + MORE_FIRST_NAMES_RAW);
  for (const k of nickMap.keys()) s.add(k);
  return s;
})();

const COMMON_RAW = `
the a an and or but if then so as at by for from in into of on onto to up with without about after before during over under between through
later afterwards afterward meanwhile finally lastly thereafter soon sorry
we you he she they it this that these those i me my our your his her their its us them him who whom whose which what when where why how
is are was were be been being am do does did done have has had having will would should could can may might must shall
not no yes also only just very more most less least much many some any all each every other another such same own than too
please thanks thank dear hi hello hey regards sincerely best cheers re fw fwd subject sent attached attachment see per next last first second third
new old high low net gross fiscal year ytd mtd qtd usd inc llc corp co ltd lp na fsb pllc pc
january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec
monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun
account accounts portfolio portfolios trust trusts family household revocable irrevocable living joint estate foundation
fund funds etf etfs bond bonds stock stocks equity equities income growth value cash money market markets bank banks financial finance
advisor advisors advisory adviser management manager managers wealth capital investment investments investing investor investors
questionnaire questionnaires intake onboarding profile profiles agreement agreements update updates reminder reminders request requests information directory portal record records worksheet checklist template instructions disclosure disclosures authorization authorisation overview
retirement ira roth rollover beneficiary beneficiaries annual quarterly monthly weekly daily review reviews report reports summary
meeting meetings notes note call calls email emails client clients customer customers tax taxes plan plans planning insurance policy policies
annuity schedule statement statements balance balances transfer transfers wire distribution distributions contribution contributions
rmd rebalance rebalancing allocation allocations target model models strategy strategies risk tolerance objective objectives goal goals
total totals subtotal details detail address phone fax mobile cell home office work date time today tomorrow yesterday
positions position holdings holding security securities symbol quantity price cost basis gain loss yield percent rate rates
tuesday agenda action actions item items follow followup discussion discussed agreed decision decisions summary overview background
service services support team group department company companies firm firms compliance legal operations research trading trade trades
cash equivalents domestic international global large small mid cap core aggressive conservative moderate balanced
treasury municipal corporate government agency agencies mortgage mortgages loan loans credit debit card cards payment payments
fee fees commission commissions expense expenses ratio ratios dividend dividends interest capital gains
north south east west northern southern eastern western central
street avenue boulevard road drive lane court place parkway circle terrace highway trail square suite apartment unit floor
united states america american federal state county city town village
mr mrs ms mx miss dr prof sir madam
here there now then still yet already again always never often sometimes
valued customer member members user users guest guests
q1 q2 q3 q4 fy cy ytd
ssn dob ein tin itin aba acct pin cvv
fbo utma ugma jtwros jtten ttee ttees itf tbe
`;
/** Account titling abbreviations ("FBO Tobias Thornberry", "UTMA"). The name model sometimes calls one of these a name. */
export const TITLING_ABBREV: Set<string> = new Set(['fbo', 'utma', 'ugma', 'jtwros', 'jtten', 'ttee', 'ttees', 'itf', 'tbe']);
export const COMMON_WORDS: Set<string> = set(COMMON_RAW);

/** Institutions and products that look like names but are not people. Never masked by the guessing layers. */
export const DEFAULT_ALLOWLIST: string[] = [
  'charles schwab', 'schwab', 'fidelity', 'fidelity investments', 'vanguard', 'morgan stanley', 'jp morgan', 'j.p. morgan', 'jpmorgan',
  'wells fargo', 'merrill lynch', 'merrill', 'raymond james', 'goldman sachs', 'bank of america', 'state street', 'edward jones',
  'ameriprise', 'lpl financial', 'northern trust', 'orion', 'pershing', 'td ameritrade', 'interactive brokers', 'blackrock', 'pimco',
  'american funds', 't. rowe price', 't rowe price', 'dimensional fund advisors', 'john hancock', 'new york life', 'mass mutual',
  'northwestern mutual', 'prudential', 'metlife', 'lincoln financial', 'transamerica', 'nationwide', 'franklin templeton', 'invesco',
  'ishares', 'spdr', 'berkshire hathaway', 'johnson & johnson', 'procter & gamble', 'wells fargo advisors', 'stifel', 'baird',
  'janney', 'oppenheimer', 'cetera', 'commonwealth financial', 'sanctuary wealth', 'altruist', 'tamarac', 'black diamond', 'envestnet',
  'salesforce', 'redtail', 'wealthbox', 'microsoft', 'google', 'amazon', 'apple',
  // Managers, brokers and insurers whose names read like a person's.
  'janus henderson', 'lord abbett', 'neuberger berman', 'eaton vance', 'cohen & steers', 'cohen and steers', 'brown advisory', 'dodge & cox', 'dodge and cox',
  'wellington management', 'loomis sayles', 'sanford bernstein', 'alliancebernstein', 'william blair', 'robert w. baird', 'morgan keegan', 'jackson national',
  'pacific life', 'principal financial', 'thrivent', 'jefferies', 'lazard', 'piper sandler', 'stephens', 'cantor fitzgerald', 'evercore', 'gabelli',
  'kayne anderson', 'hennessy funds', 'dreyfus', 'federated hermes', 'thornburg', 'putnam', 'calamos', 'artisan partners', 'harris associates',
  'morningstar', 'moody\'s', 'standard & poor\'s', 'dow jones', 'thomson reuters', 'robert half', 'jackson hewitt', 'h&r block', 'charles river',
  'fisher investments', 'edelman financial', 'hilliard lyons', 'schwab intelligent portfolios', 'vanguard total stock market',
  // Places a name model tends to read as a person: resort towns, island and beach names, and cities with two words.
  'jackson hole', 'naples', 'hilton head', 'hilton head island', 'fort myers', 'marco island', 'bonita springs', 'palm beach', 'west palm beach', 'boca raton', 'key west',
  'cape coral', 'fort lauderdale', 'sarasota', 'tampa', 'myrtle beach', 'virginia beach', 'long island', 'cape cod', 'martha\'s vineyard', 'park city', 'santa fe', 'santa barbara',
  'santa monica', 'san diego', 'san jose', 'san antonio', 'san francisco', 'los angeles', 'las vegas', 'new orleans', 'palo alto', 'menlo park', 'beverly hills', 'silicon valley',
  // Accounting, law and banking firms named after people.
  'grant thornton', 'thomas weisel', 'robert baird', 'alex brown', 'alex. brown', 'chase manhattan', 'stanley black & decker', 'stanley black and decker', 'morgan lewis', 'carter ledyard', 'baker tilly', 'sterne agee',
];

const TITLE_WORDS = set('mr mrs ms mx miss dr prof professor judge rev reverend atty attorney sen senator rep representative hon honorable sir madam deputy officer detective sergeant sgt trooper lieutenant lt captain capt commissioner mayor');
export function isTitleWord(foldedToken: string): boolean {
  return TITLE_WORDS.has(foldedToken);
}

const SUFFIX_WORDS = set('jr sr ii iii iv v md phd cpa cfp esq dds');
export function isSuffixWord(foldedToken: string): boolean {
  return SUFFIX_WORDS.has(foldedToken);
}

const ORG_WORDS = set('trust foundation estate household family llc inc corp company partnership partners lp fund holdings group associates ltd');
export function isOrgWord(foldedToken: string): boolean {
  return ORG_WORDS.has(foldedToken);
}

const FIRM_WORDS = set('capital partners industries group holdings fund funds bank advisors advisers investments investment financial management associates llc inc corp company co ltd lp securities wealth asset assets bancorp insurance mutual brothers');
/** Words that make a surname look like part of a company name rather than a person. */
export function isFirmWord(foldedToken: string): boolean {
  return FIRM_WORDS.has(foldedToken);
}

const COMPANY_TAIL = set('title escrow mortgage lending realty realtors bank bancorp insurance assurance hospital clinic pharmacy securities financial investments advisors advisers management capital holdings industries associates');
/** A word that, right after or at the end of a capitalised guess, says the guess is a company ("Gulfcoast Title", "Harbor Lending"). */
export function isCompanyTail(foldedToken: string): boolean {
  return COMPANY_TAIL.has(foldedToken);
}

export const US_STATES =
  'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY';
/** State names written out, for "Naples, Florida 34109". Matched only when a ZIP code follows. */
export const US_STATE_NAMES =
  'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|District of Columbia|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming';
