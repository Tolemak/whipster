# Whipster

Pikselowa kotodziewczynka z biczem dla osób, które uruchamiają agentów AI do programowania. Pokazuje w jednym panelu sesje z Claude Code, Codexa, Groka i OpenCode, zatwierdza za Ciebie polecenia z listy i odsyła agenta do pracy, gdy kończy, a w planie zostały otwarte kroki.

[English version](README.md)

![Kotodziewczynka biega po kartach sesji i strzela z bicza](docs/demo.png)

## Instalacja

Instalatory są publikowane na [stronie wydań](https://github.com/Tolemak/whipster/releases). Jeśli nie ma tam jeszcze żadnego wydania, uruchom ze źródeł.

| System | Plik | Stan |
| --- | --- | --- |
| Windows 10/11 x64 | `Whipster-<wersja>-win-x64.exe` | ✅ zbudowany i uruchomiony na Windows 11 |
| macOS, Apple silicon / Intel | `Whipster-<wersja>-mac-arm64.dmg` / `-mac-x64.dmg` | ⚠️ eksperymentalny, niesprawdzony na prawdziwym komputerze |
| Linux x64 | `Whipster-<wersja>-linux-x86_64.AppImage` | ⚠️ eksperymentalny, niesprawdzony na prawdziwym komputerze |

- Instalatory nie są podpisane, więc system ostrzega: [co zrobić przy pierwszym uruchomieniu](docs/release.pl.md#ostrzeżenia-przy-pierwszym-uruchomieniu).
- Hooki łączące Whipstera z agentami uruchamiają `node`, więc potrzebują Node.js 24 lub nowszego w `PATH`. **Podłącz** powie, gdy go brakuje.
- Whipster startuje razem z systemem i czeka w zasobniku. Oba wyłączysz w **Ustawieniach**.

### Uruchomienie ze źródeł

Potrzebujesz Node.js 26 lub nowszego.

```sh
npm ci
npm start
```

### Pierwsze uruchomienie

Otwórz panel ikoną w zasobniku i wybierz **Podłącz** przy narzędziu. Whipster pokazuje plik, który zmieni, i zostawia kopię `.whipster.bak`. Codex poprosi o zaufanie nowym hookom w `/hooks`; Grok uruchamia hooki tylko w zaufanych folderach. `npm run demo` w drugim terminalu pokazuje działanie bez agenta. Zgody i bicz działają tylko w Claude Desktop, dopóki nie włączysz innych narzędzi.

## Co robi

- Zbiera w jednym panelu sesje z Claude Code, Codexa, Groka i OpenCode.
- Zatwierdza polecenia z listy, np. `npm test` i `git status`, oraz odczyty w projekcie. Inne prośby czekają w panelu na kliknięcie, a gdy panel jest schowany, pojawia się powiadomienie systemowe.
- Strzela z bicza, gdy agent kończy turę, a w planie zostały otwarte kroki, i odsyła go do pracy. Ciosy z patrolu są tylko na pokaz.
- Wypuszcza kotodziewczynkę na pulpit, jeśli włączysz to w **Ustawieniach**. Pokazuje, ile zgód czeka. Kliknij ją, żeby otworzyć panel, albo złap i rzuć (Windows; macOS niesprawdzony, nie na Linuksie).
- Liczy każdą zmianę (zgody, strzały, zadania skończone po strzale) i oznacza agenta, który milczy od dziesięciu minut.
- Wysuwa na wierzch okno sesji (Windows; macOS niesprawdzony, Linux nieobsługiwany).

![Whipster pyta o polecenie](docs/approval.png)

![Kotodziewczynka chodzi po pulpicie i strzela z bicza](docs/desktop.png)

| Narzędzie | Sesje | Zgody | Bicz |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | tak | tak | tak |
| Codex | tak | tak | tak |
| Grok | tak | nie, Grok nie ma do tego hooka | tak |
| OpenCode 1.x | tak | tak | tak |

Bicz jest potwierdzony w prawdziwej sesji Claude Code w aplikacji desktopowej, reszta na symulowanych zdarzeniach.

## Router i zużycie

Zakładka **Router** rozdziela pracę między agentów: tworzysz zbiorniki, np. na testy albo przegląd, a zadanie bierze wolny agent z dużym zapasem limitu, w tle albo w swojej otwartej sesji. Szczegóły: [router, ustawienia i role](docs/router.pl.md) oraz [komendy w tle](docs/runners.pl.md).

Zakładka **Zużycie** pokazuje, ile zostało z każdego abonamentu, i szacuje koszt według cennika API: [zużycie](docs/usage.pl.md).

## Bezpieczeństwo

- Whipster nie rusza myszką i nie czyta ekranu. Odpowiada przez hooki narzędzi, więc odpowiedź trafia tylko do sesji, która pytała.
- Na start zgody i bicz działają tylko w Claude Desktop. Możesz włączyć inne narzędzia i ograniczyć całość do wybranych folderów.
- Polecenia z operatorami powłoki, zmiennymi, cudzysłowami, ścieżkami spoza projektu lub nazwami plików z sekretami nigdy nie przechodzą automatycznie. Testy i lint z listy uruchamiają kod projektu: usuń je, jeśli projektowi nie ufasz.
- Na zgody w Twoich sesjach nie odpowiada żaden model AI. W Routerze o gotowych zmianach domyślnie decyduje prowadzący agent, a proste komendy sprawdzające ruszają bez pytania. W każdym zbiorniku możesz przejąć jedno i drugie.
- Sam Whipster pobiera tylko cennik API z [models.dev](https://models.dev). Czyta logi Claude Code i Codexa na tym komputerze i zachowuje z nich tylko liczby. Przekazane zadania trafiają do agentów ze zbiornika. Więcej: [bezpieczeństwo](SECURITY.md#data-and-network) (po angielsku).
- Gdy Whipster jest zamknięty albo nie odpowiesz w ciągu minuty, narzędzie pokaże zwykłe pytanie. Bicz [wie, kiedy przestać](docs/router.pl.md#kiedy-bicz-przestaje).

Whipster to niezależny projekt, niepowiązany z Anthropic, OpenAI, xAI ani OpenCode.

## Usuwanie

Żeby usunąć Whipstera, najpierw kliknij **Odłącz** i **Odłącz router** przy każdym narzędziu, a potem odinstaluj aplikację i usuń `~/.whipster`. Inaczej hooki zostaną w narzędziach.

## Więcej

- [Uruchomienie bez okna](docs/headless.pl.md), na serwerze bez pulpitu.
- [Współpraca](CONTRIBUTING.md) (po angielsku). Sprawdzenia: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
- [Zmiany](CHANGELOG.md) (po angielsku).
- [Sprawdzenie pobranego pliku](docs/release.pl.md#sprawdzenie-pobranego-pliku).

## Licencja

[MIT](LICENSE)
