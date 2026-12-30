# Przewodnik

[English version](guide.md) · [↑ README](../README.pl.md)

## Pierwsze uruchomienie

- Instalatory nie są podpisane, więc system ostrzega: [co zrobić przy pierwszym uruchomieniu](release.pl.md#ostrzeżenia-przy-pierwszym-uruchomieniu).
- Hooki łączące Whipstera z agentami uruchamiają `node`, więc potrzebują Node.js 24 lub nowszego w `PATH`. **Podłącz** powie, gdy go brakuje.
- Whipster startuje razem z systemem i czeka w zasobniku. Oba wyłączysz w **Ustawieniach**.

1. Uruchom Whipstera. Panel otworzy się sam. Gdy Whipster wystartował razem z systemem, kliknij ikonę w zasobniku.
2. W **Ustawieniach**, w części **Połączenia**, wybierz **Podłącz** przy narzędziu. Whipster pokaże plik, który zmieni, i poprosi o potwierdzenie. Z istniejącego pliku zostawia kopię `.whipster.bak`; dla OpenCode dodaje własny plik wtyczki, bez kopii.
3. Zacznij w narzędziu nową sesję i wyślij polecenie. Codex poprosi o zaufanie nowym hookom w `/hooks`; Grok uruchamia hooki tylko w zaufanych folderach.
4. Otwórz **Pulpit**. Sesja jest w części **Pracuje**, dopóki nie skończy tury, a potem w **Zakończone sesje**.
5. Na start zgody i bicz działają tylko w Claude Desktop. Dla innych narzędzi zaznacz **Obsługuj zgody** i **Używaj bicza** w **Ustawieniach**, w części **Zgody i bicz**. Grok nie ma zgód.

Żeby zobaczyć działanie bez agenta, uruchom `npm ci` i `npm run demo`. Pokaz trwa 60 sekund, z wymyślonymi agentami i w folderze tymczasowym, i nie rusza Twoich ustawień. Potrzebujesz do tego [źródeł](../README.pl.md#instalacja); instalator tego nie zawiera.

## Co robi

- Zbiera w jednym panelu sesje z Claude Code, Codexa, Groka i OpenCode.
- Zatwierdza polecenia z listy, np. `npm test` i `git status`, oraz odczyty w projekcie. Inne prośby czekają w panelu na kliknięcie, a gdy panel jest schowany, pojawia się powiadomienie systemowe. Gdy panel jest w tle, Whipster powiadamia też raz o każdej zmianie czekającej na Twoją decyzję, czekającej sesji, wyczerpaniu limitu, błędzie sesji i raporcie nieodebranym przez bezczynnego prowadzącego. Przy starcie pomija wcześniejsze zdarzenia.
  - Jedno powiadomienie przychodzi też, gdy pracująca sesja milczy od 10 minut, i jedno przypomnienie, gdy sesja lub zmiana czeka na Ciebie od 15 minut. Nowa aktywność w sesji zaczyna oba odliczania od nowa; dla sesji czas uśpienia komputera się nie liczy. Sesja zatrzymana na limicie nie liczy się jako milcząca, a przypomnienie dostaje dopiero 15 minut po odnowieniu limitu.
  - [Własna komenda](headless.pl.md#powiadomienia-przez-własną-komendę) może przekazać wszystkie te powiadomienia poza komputer. Domyślnie jest wyłączona.
  - Aktywność to zdarzenie z hooka, wywołanie routera albo nowy wpis w zapisie rozmowy sesji. Długie polecenie, które nic tam nie zapisuje, liczy się jako cisza, podobnie może być z długo pracującym subagentem, który ma własny zapis. Ciszy nie sprawdza się dla narzędzia, które nie podaje Whipsterowi zapisu rozmowy. Po restarcie Whipstera oba odliczania sesji, która nie stała na limicie, zaczynają się dopiero od jej następnego zdarzenia.
- Pokazuje, że otwarta sesja Claude Code stanęła na limicie i kiedy limit się odnowi, jeśli Claude Code poda ten czas (jeszcze nie w 0.2.0).
  - Jedno powiadomienie mówi, że limit się odnowił, także po restarcie Whipstera. Gdy panel jest na wierzchu, pokazuje to tylko panel. Whipster nigdy nie wznawia sesji; robisz to Ty.
  - Po restarcie zna tylko sesje, których proces nadal widzi. Jeśli jakiś hook zadziałał, gdy Whipster był zamknięty, zapomina zapisane sesje.
  - Codex, Grok i OpenCode nie mówią Whipsterowi, że sesja stanęła na limicie, więc dla nich tego nie pokazuje.
- Strzela z bicza, gdy agent kończy turę, a w planie zostały otwarte kroki, i odsyła go do pracy. Ciosy z patrolu są tylko na pokaz.
- Wypuszcza kotodziewczynkę na pulpit, jeśli włączysz to w **Ustawieniach**. Pokazuje, ile zgód czeka. Kliknij ją, żeby otworzyć panel, albo złap i rzuć (Windows; macOS niesprawdzony, nie na Linuksie).
- Liczy każdą zmianę (zgody, strzały, zadania skończone po strzale) i oznacza agenta, który milczy od dziesięciu minut.
- Wysuwa na wierzch okno sesji (Windows; macOS niesprawdzony, Linux nieobsługiwany).

![Whipster pyta o polecenie](approval.png)

| Narzędzie | Sesje | Zgody | Bicz |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | tak | tak | tak |
| Codex | tak | tak | tak |
| Grok | tak | nie, Grok nie ma do tego hooka | tak |
| OpenCode 1.x | tak | tak | tak |

Tabela mówi, co Whipster obsługuje, a nie co sprawdzono na żywo. Sprawdzone dotąd z prawdziwymi narzędziami:

- Claude Code przekazał zadanie Codexowi w tle, ze zgodą, osobnym worktree, sprawdzeniem i raportem.
- Bicz odesłał do pracy prawdziwą sesję Claude Code w aplikacji desktopowej.
- Whipster działał [bez okna](headless.pl.md) na Ubuntu 26.04, z Claude Code i Codexem jako wykonawcami w tle.
- Zadanie trafiło do otwartej sesji przy prawdziwym Claude Code i symulowanym Codeksie.

Grok i OpenCode jako wykonawcy w tle nie były jeszcze próbowane. Resztę sprawdzono na symulowanych zdarzeniach.

## Router i zużycie

Zakładka **Router** rozdziela pracę między agentów: tworzysz zbiorniki, np. na testy albo przegląd, a zadanie bierze wolny agent z dużym zapasem limitu, w tle albo w swojej otwartej sesji. Szczegóły: [router, ustawienia i role](router.pl.md) oraz [komendy w tle](runners.pl.md).

Zakładka **Zużycie i wyniki** pokazuje, ile zostało z każdego abonamentu, i szacuje koszt według cennika API: [zużycie](usage.pl.md).

## Bezpieczeństwo

- Whipster nie rusza myszką i nie czyta ekranu. Odpowiada przez hooki narzędzi, więc odpowiedź trafia tylko do sesji, która pytała.
- Na start zgody i bicz działają tylko w Claude Desktop. Możesz włączyć inne narzędzia i ograniczyć całość do wybranych folderów.
- Polecenia z operatorami powłoki, zmiennymi, cudzysłowami, ścieżkami spoza projektu lub nazwami plików z sekretami nigdy nie przechodzą automatycznie. Testy i lint z listy uruchamiają kod projektu: usuń je, jeśli projektowi nie ufasz.
- Na zgody w Twoich sesjach nie odpowiada żaden model AI. W Routerze o gotowych zmianach domyślnie decyduje prowadzący agent, a proste komendy sprawdzające ruszają bez pytania. W każdym zbiorniku możesz przejąć jedno i drugie.
- Sam Whipster pobiera tylko cennik API z [models.dev](https://models.dev). Czyta logi Claude Code i Codexa na tym komputerze i zachowuje z nich tylko liczby. Przekazane zadania trafiają do agentów ze zbiornika. Więcej: [bezpieczeństwo](../SECURITY.md#data-and-network) (po angielsku).
- Gdy Whipster jest zamknięty albo nie odpowiesz w ciągu minuty, narzędzie pokaże zwykłe pytanie. Bicz [wie, kiedy przestać](router.pl.md#kiedy-bicz-przestaje).

Whipster to niezależny projekt, niepowiązany z Anthropic, OpenAI, xAI ani OpenCode.

## Usuwanie

Żeby usunąć Whipstera, najpierw kliknij **Odłącz** przy każdym narzędziu i **Odłącz router** tam, gdzie jest, wyłącz w **Ustawieniach** start razem z systemem, a potem odinstaluj aplikację. Inaczej hooki zostaną w narzędziach, a w Linuksie także wpis autostartu.

Zanim usuniesz `~/.whipster`, zajrzyj do `~/.whipster/runs`: są tam zmiany, o których nie zdecydowano, i odłożone łatki. Kopie `.whipster.bak` obok plików ustawień narzędzi zostają; usuń je, gdy nie będą już potrzebne.
