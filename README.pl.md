# Whipster

Pikselowa kotodziewczynka z biczem, która pilnuje agentów AI, odpowiada na proste prośby o zgodę i pogania agentów, gdy kończą za wcześnie. Dla osób, które uruchamiają kilku agentów naraz.

[English version](README.md)

![Kotodziewczynka chodzi po pulpicie i strzela z bicza](docs/desktop.png)

![Kotodziewczynka chodzi po dolnym pasku i strzela z bicza](docs/demo.png)

## Pobieranie

Instalatory są w [najnowszym wydaniu](https://github.com/Tolemak/whipster/releases/latest).

| System | Plik | Stan |
| --- | --- | --- |
| Windows 10/11 x64 | `Whipster-<wersja>-win-x64.exe` | ✅ zbudowany i uruchomiony na Windows 11 |
| macOS, Apple silicon / Intel | `Whipster-<wersja>-mac-arm64.dmg` / `-mac-x64.dmg` | ⚠️ eksperymentalny, niesprawdzony na prawdziwym komputerze |
| Linux x64 | `Whipster-<wersja>-linux-x86_64.AppImage` | ⚠️ eksperymentalny, niesprawdzony na prawdziwym komputerze |

- Instalatory nie są podpisane, więc system ostrzega: [co zrobić przy pierwszym uruchomieniu](docs/release.pl.md#ostrzeżenia-przy-pierwszym-uruchomieniu).
- Hooki łączące Whipstera z agentami uruchamiają `node`, więc potrzebują Node.js 24 lub nowszego w `PATH`. **Podłącz** powie, gdy go brakuje.
- Whipster startuje razem z systemem i czeka w zasobniku. Oba wyłączysz w **Ustawieniach**.

![Whipster pyta o polecenie](docs/approval.png)

## Co robi

- Zbiera w jednym panelu sesje z Claude Code, Codexa, Groka i OpenCode.
- Zatwierdza polecenia z listy, np. `npm test` i `git status`. Reszta czeka w panelu na kliknięcie, a gdy panel jest schowany, pojawia się powiadomienie systemowe.
- Strzela z bicza, gdy agent kończy turę, a w planie zostały otwarte kroki, i odsyła go do pracy. Ciosy z patrolu są tylko na pokaz.
- Na dolnym pasku panelu pogania agentów: każda pracująca sesja i wywołany agent idzie tam z nazwą projektu, cichy wolniej, a czekający na Ciebie stoi ze znakiem zapytania.
- Wypuszcza kotodziewczynkę na pulpit, jeśli włączysz to w **Ustawieniach**. Pokazuje, ile zgód czeka. Kliknij ją, żeby otworzyć panel, albo złap i rzuć (nie na Linuksie).
- Liczy każdą zmianę (zgody, strzały, zadania skończone po strzale) i oznacza agenta, który milczy od dziesięciu minut.
- Wysuwa na wierzch okno sesji (Windows; macOS niesprawdzony, Linux nieobsługiwany).

| Narzędzie | Sesje | Zgody | Bicz |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | tak | tak | tak |
| Codex | tak | tak | tak |
| Grok | tak | nie, Grok nie ma do tego hooka | tak |
| OpenCode 1.x | tak | tak | tak |

Bicz jest potwierdzony w prawdziwej sesji Claude Code w aplikacji desktopowej, reszta na symulowanych zdarzeniach.

## Pulpit, router i zużycie

Zakładka **Pulpit** pokazuje, co czeka na Ciebie (zgody i zmiany do decyzji), a pod tym pracujące sesje z agentami, których wezwały.

Router, ustawiany w zakładce **Router**, rozdziela pracę między agentów: tworzysz zbiorniki, np. na testy albo przegląd, a zadanie bierze wolny agent z dużym zapasem limitu, w tle albo w swojej otwartej sesji. Zmiana, która przeszła sprawdzenie, czeka na decyzję; taką, której sprawdzenie się nie udało albo nie ruszyło, można przyjąć tylko z zapisanym powodem. Szczegóły: [router, ustawienia i role](docs/router.pl.md) oraz [komendy w tle](docs/runners.pl.md).

Zakładka **Zużycie i wyniki** pokazuje, ile zostało z każdego abonamentu, szacunkowy koszt według cennika API i to, jak radzą sobie agenci: [zużycie](docs/usage.pl.md).

## Uruchomienie ze źródeł

Potrzebujesz Node.js 26 lub nowszego.

```sh
npm ci
npm start
```

Otwórz panel ikoną w zasobniku, przejdź do **Ustawień** i wybierz **Podłącz** przy narzędziu. Whipster pokazuje plik, który zmieni, i zostawia kopię `.whipster.bak`. Codex poprosi o zaufanie nowym hookom w `/hooks`; Grok uruchamia hooki tylko w zaufanych folderach. `npm run demo` w drugim terminalu pokazuje działanie bez agenta.

Żeby usunąć Whipstera, najpierw kliknij **Odłącz** i **Odłącz router** przy każdym narzędziu, a potem odinstaluj aplikację i usuń `~/.whipster`. Inaczej hooki zostaną w narzędziach.

Sprawdzenia: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.

Serwer bez pulpitu: [uruchomienie bez okna](docs/headless.pl.md).

Więcej: [współpraca](CONTRIBUTING.md), [zmiany](CHANGELOG.md) (po angielsku) i [wydania](docs/release.pl.md).

## Bezpieczeństwo

- Whipster nie rusza myszką i nie czyta ekranu. Odpowiada przez hooki narzędzi, więc odpowiedź trafia tylko do sesji, która pytała.
- Na start zgody i bicz działają tylko w Claude Desktop. Możesz włączyć inne narzędzia i ograniczyć całość do wybranych folderów.
- Polecenia z operatorami powłoki, zmiennymi, cudzysłowami, ścieżkami spoza projektu lub nazwami plików z sekretami nigdy nie przechodzą automatycznie. Testy i lint z listy uruchamiają kod projektu: usuń je, jeśli projektowi nie ufasz.
- Na zgody w Twoich sesjach nie odpowiada żaden model AI. W Routerze o gotowych zmianach domyślnie decyduje prowadzący agent, a proste komendy sprawdzające ruszają bez pytania. W każdym zbiorniku możesz przejąć jedno i drugie.
- Sam Whipster pobiera tylko cennik API z [models.dev](https://models.dev). Czyta logi Claude Code i Codexa na tym komputerze i zachowuje z nich tylko liczby. Przekazane zadania trafiają do agentów ze zbiornika. Więcej: [bezpieczeństwo](SECURITY.md#data-and-network) (po angielsku).
- Gdy Whipster jest zamknięty albo nie odpowiesz w ciągu minuty, narzędzie pokaże zwykłe pytanie. Bicz [wie, kiedy przestać](docs/router.pl.md#kiedy-bicz-przestaje).

Whipster to niezależny projekt, niepowiązany z Anthropic, OpenAI, xAI ani OpenCode.

## Licencja

[MIT](LICENSE)
