+++
title = "Vítejte"
description = "Co je Sonic Playground a jak ho používat: ručně vybíraný hudební deník v angličtině a češtině, ve kterém recenze zároveň učí."
path = "cs/welcome"
template = "welcome.html"

[extra]

[extra.translation]
of = "06aec23e44a6"
+++

## Co to je

Sonic Playground je hudební deník, který píše jeden člověk, jeho autor. Každou skladbu tu vybral
ručně a každá má vlastní recenzi: co je to za píseň, jak je postavená, odkud pochází a co dělá
s posluchačem. Hudbu nevybírá algoritmus žádné streamovací služby. Jediná doporučení, která web
spočítá, jsou související skladby pod každou recenzí a z nich sestavené rádio přehrávače; řadí je
podle žánrů, pocitů, pojmů a nástrojů, které mají dvě skladby společné. Nejsou tu reklamy ani
registrace.

Recenze jsou zároveň krátké lekce. Z {{ <catalogue_number of="tracks" /> }} recenzí jich
{{ <catalogue_number of="concept" /> }} pojmenovává hudební pojmy, které skladba předvádí,
a každý odkazuje do {{ <term_link kind="concept" text="slovníčku" lang="cs" /> }};
{{ <catalogue_number of="learning" /> }} obsahuje průvodce poslechem, který skladbou provede část
po části, a kde je čas dané části známý, kliknutím na něj přetočíte přehrávač právě tam.
{{ <catalogue_number of="sources" /> }} uvádí své zdroje, {{ <catalogue_number of="credits" /> }}
autorské údaje a {{ <catalogue_number of="musicbrainz" /> }} odkazuje na otevřené identifikátory
nahrávky.

Deník je dvojjazyčný. Každá stránka i každá recenze existuje v angličtině i v češtině a přepínač
jazyka otevře tutéž stránku v druhém jazyce.

{{ <figure src="images/colors_1.png" alt="Malba: člověk v bílé košili, viděný zezadu, zvedá obě ruce do víru růžové, červené, modré a zlaté barvy." /> }}

## Jak ho používat

1. **Pusťte hudbu kdekoli.** Přehrávač ve spodní části obrazovky hraje dál, zatímco procházíte
   web. Skladby přidáte do jeho fronty z kterékoli karty, celý seznam pustíte najednou, nebo
   necháte vybrat tlačítko náhodné skladby.
2. **Vyberte si, kudy vstoupit.** Procházejte podle
   {{ <term_link kind="genre" text="rodiny žánrů" lang="cs" /> }},
   {{ <term_link kind="sentiment" text="pocitu" lang="cs" /> }},
   {{ <term_link kind="concept" text="pojmu" lang="cs" /> }} nebo
   {{ <term_link kind="instrument" text="nástroje" lang="cs" /> }}, nebo hledejte v celém textu
   všech recenzí v {{ <explorer_link text="průzkumníku na úvodní stránce" lang="cs" /> }}.
3. **Čtěte a poslouchejte zároveň.** Recenze vypráví, jak píseň vznikla, provede vás jejím
   poslechem a upozorní na skladby, se kterými souvisí.
4. **Sledujte souvislosti.** Každý žánr, pocit, pojem i nástroj má stránku se všemi skladbami,
   které ho sdílejí, a [přehledy](@/pages/insights.cs.md) promění celý katalog v grafy, na které
   se dá klikat.
5. **Dívejte se na hudbu.** Vizualizér promění to, co hraje, v pohyblivé obrazy, klidně přes
   celou obrazovku: {{ <visualiser_link text="otevřít vizualizér" /> }}.
