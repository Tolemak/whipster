# Whipster

Pikselowa kotodziewczynka z biczem, która mieszka w oknie Whipstera, pilnuje agentów AI, odpowiada na proste prośby o zgodę i pogania agentów, gdy kończą za wcześnie. Dla osób, które uruchamiają kilku agentów naraz.

[English version](README.md)

![Kotodziewczynka biega po kartach sesji i strzela z bicza](docs/demo.png)

## Pobieranie

Instalatory są w [najnowszym wydaniu](https://github.com/Tolemak/whipster/releases/latest).

| System | Plik | Stan |
| --- | --- | --- |
| Windows 10/11 x64 | `Whipster-<wersja>-win-x64.exe` | ✅ zbudowany i uruchomiony na Windows 11 |
| macOS, Apple silicon / Intel | `Whipster-<wersja>-mac-arm64.dmg` / `-mac-x64.dmg` | ⚠️ eksperymentalny, niesprawdzony na prawdziwym komputerze |
| Linux x64 | `Whipster-<wersja>-linux-x86_64.AppImage` | ⚠️ eksperymentalny, niesprawdzony na prawdziwym komputerze |

- Instalatory nie są podpisane, więc system ostrzega. Windows: **Więcej informacji**, potem **Uruchom mimo to**. macOS: otwórz aplikację raz, potem **Ustawienia systemowe → Prywatność i ochrona → Otwórz mimo to**. Linux: nadaj AppImage `chmod +x` i uruchom.
- Hooki łączące Whipstera z agentami uruchamiają `node`, więc potrzebują Node.js 24 lub nowszego w `PATH`. **Podłącz** powie, gdy go brakuje.
- Whipster startuje razem z systemem i czeka w zasobniku. Oba wyłączysz w **Ustawieniach**.

![Whipster pyta o polecenie](docs/approval.png)

## Co robi

- Zbiera w jednym panelu sesje z Claude Code, Codexa, Groka i OpenCode.
- Zatwierdza polecenia z listy, np. `npm test` i `git status`. Reszta czeka w panelu na kliknięcie, a gdy panel jest schowany, pojawia się powiadomienie systemowe.
- Strzela z bicza, gdy agent kończy turę, a w planie zostały otwarte kroki, i odsyła go do pracy. Ciosy z patrolu są tylko na pokaz.
- Liczy każdą zmianę (zgody, strzały, zadania skończone po strzale) i oznacza agenta, który milczy od dziesięciu minut.
- Wysuwa na wierzch okno sesji (Windows; macOS niesprawdzony, Linux nieobsługiwany).

| Narzędzie | Sesje | Zgody | Bicz |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | tak | tak | tak |
| Codex | tak | tak | tak |
| Grok | tak | nie, Grok nie ma do tego hooka | tak |
| OpenCode 1.x | tak | tak | tak |

Bicz jest potwierdzony w prawdziwej sesji Claude Code w aplikacji desktopowej, reszta na symulowanych zdarzeniach.

## Router i zużycie

Zakładka **Router** rozdziela pracę między agentów: tworzysz zbiorniki, np. na testy albo przegląd, a zadanie bierze wolny agent z dużym zapasem limitu, w tle albo w swojej otwartej sesji. Agenci łączą się z nią przez MCP. Szczegóły: [router i ustawienia](docs/router.pl.md) oraz [komendy w tle](docs/runners.pl.md). Agenci mogą dostać [rolę](docs/router.pl.md#role-i-oceny-zadań) z lokalnego katalogu.

Zakładka **Zużycie** pokazuje, ile zostało z każdego abonamentu, i szacuje koszt według cennika API: [zużycie](docs/usage.pl.md).

## Uruchomienie ze źródeł

```sh
npm ci
npm start
```

Otwórz panel ikoną w zasobniku i wybierz **Podłącz** przy narzędziu. Whipster pokazuje plik, który zmieni, i zostawia kopię `.whipster.bak`. Codex poprosi o zaufanie nowym hookom w `/hooks`; Grok uruchamia hooki tylko w zaufanych folderach. `npm run demo` w drugim terminalu pokazuje działanie bez agenta.

Sprawdzenia: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.

## Uruchomienie bez okna

Na serwerze bez pulpitu uruchom Whipstera z `--headless`: bez ikony w zasobniku, panelu i powiadomień, a mostek i Router działają dalej. Na Linuksie przełącza też Electrona na platformę headless, więc nie potrzebuje ekranu. Nikt nie kliknie w panelu, więc prośba, która czekałaby tam na odpowiedź, jest od razu odrzucana, chyba że dopuszczają ją reguły (komendy z listy, pule, które nie pytają, zapamiętane sprawdzenia). Narzędzia z wyłączonymi zatwierdzeniami w Whipsterze dalej pytają we własnym oknie. Pula, w której to ty decydujesz o gotowych zmianach, czeka na ciebie bez końca, więc ustaw w niej decyzję agenta prowadzącego. Narzędzia podłącz i Router ustaw wcześniej, w panelu albo w `~/.whipster`.

```sh
./Whipster.AppImage --headless --ozone-platform=headless
```

Jako usługa użytkownika: `ExecStart=/opt/Whipster.AppImage --headless --ozone-platform=headless` z `Restart=on-failure` w `~/.config/systemd/user/whipster.service`, potem `loginctl enable-linger` dla tego użytkownika.

## Bezpieczeństwo

- Whipster nie rusza myszką i nie czyta ekranu. Odpowiada przez hooki narzędzi, więc odpowiedź trafia tylko do sesji, która pytała.
- Na start zgody i bicz działają tylko w Claude Desktop. Możesz włączyć inne narzędzia i ograniczyć całość do wybranych folderów.
- Polecenia z operatorami powłoki, zmiennymi, cudzysłowami, ścieżkami spoza projektu lub nazwami plików z sekretami nigdy nie przechodzą automatycznie. Testy i lint z listy uruchamiają kod projektu: usuń je, jeśli projektowi nie ufasz.
- Na zgody w Twoich sesjach nie odpowiada żaden model AI. W Routerze o gotowych zmianach domyślnie decyduje prowadzący agent, a proste komendy sprawdzające ruszają bez pytania. W każdym zbiorniku możesz przejąć jedno i drugie.
- Sieć: Whipster raz na dobę pobiera cennik API z [models.dev](https://models.dev). Co 5 minut pyta narzędzia agentów o ich limity i nie czyta haseł ani tokenów. Listę uruchomionych procesów czyta tylko na tym komputerze. Przekazane zadania trafiają do agentów ze zbiornika i są zapisane w `~/.whipster/tasks.json`.
- Gdy Whipster jest zamknięty albo nie odpowiesz w ciągu minuty, narzędzie pokaże zwykłe pytanie. Bicz przestaje po trzech użyciach na polecenie, przy pytaniu, w trybie planowania i podczas pracy w tle.

Whipster to niezależny projekt, niepowiązany z Anthropic, OpenAI, xAI ani OpenCode.

## Licencja

[MIT](LICENSE)
