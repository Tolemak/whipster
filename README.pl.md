# Whipster

Pikselowa kotodziewczynka z biczem, która chodzi po pulpicie, pilnuje agentów AI, odpowiada na proste prośby o zgodę i pogania agentów, gdy kończą za wcześnie. Dla osób, które uruchamiają kilku agentów naraz.

[English version](README.md)

![Kotodziewczynka biega po kartach sesji i strzela z bicza](docs/demo.png)

![Whipster pyta o polecenie](docs/approval.png)

## Co robi

- Zbiera w jednym panelu sesje z Claude Code, Codexa, Groka i OpenCode. Same sesje zostają w swoich narzędziach, a z panelu znikają do pół minuty po zamknięciu programu.
- Zatwierdza polecenia z listy, np. `npm test` i `git status`. Reszta czeka w dymku na kliknięcie.
- Biega, skacze i strzela z bicza po całym panelu. Ciosy z patrolu są tylko na pokaz. Można ją złapać i rzucić.
- Strzela naprawdę, gdy agent kończy turę, a w planie zostały otwarte kroki, i odsyła go do pracy.
- Liczy każdą zmianę: zgody, strzały i zadania skończone po strzale. Zmiana zaczyna się o 6 rano, więc 3 w nocy to nadal poprzedni dzień.
- Oznacza agenta, który milczy od dziesięciu minut.
- Wysuwa na wierzch okno, w którym działa sesja (Windows; macOS niesprawdzony, Linux nieobsługiwany). W Claude Desktop pokazuje aplikację, a nie konkretną rozmowę.

| Narzędzie | Sesje | Zgody | Bicz |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | tak | tak | tak |
| Codex | tak | tak | tak |
| Grok | tak | nie, Grok nie ma do tego hooka | tak |
| OpenCode 1.x | tak | tak | tak |

Bicz jest potwierdzony w prawdziwej sesji Claude Code w aplikacji desktopowej. Reszta jest na razie sprawdzona na symulowanych zdarzeniach.

## Router

![Zbiorniki na zadania z agentami w kolejności i ich limitami](docs/router.png)

Zakładka **Router** rozdziela pracę między agentów: tworzysz zbiorniki, np. na testy albo przegląd, a zadanie bierze wolny agent z dużym zapasem limitu, w tle albo w swojej otwartej sesji. O przyjęciu gotowej zmiany decyduje prowadzący, inny agent albo Ty. Agenci łączą się z nią przez MCP. Zasady zbiorników, podagentów i plik ustawień: [router i ustawienia](docs/router.pl.md).

## Zużycie

![Limity kont i koszt dzienny (dane przykładowe)](docs/usage.png)

Zakładka **Zużycie** pokazuje, ile zostało z każdego abonamentu i ile już poszło.

- Claude Code, Codex i Grok same podają limity. Whipster co 5 minut pyta o nie same narzędzia, a haseł ani tokenów nie czyta.
- OpenCode nie udostępnia limitu, więc wpisujesz go ręcznie.
- Tokeny są liczone z logów Claude Code i Codexa na tym komputerze. Sumy dzienne zostają nawet po usunięciu logów.
- Koszt to szacunek według cennika API pobieranego z [models.dev](https://models.dev), a nie kwota z abonamentu.

## Uruchomienie

Potrzebny jest Node.js 24 lub nowszy.

```sh
npm ci
npm start
```

Kliknij postać, aby otworzyć panel, i wybierz **Podłącz** przy narzędziu. Whipster pokazuje, który plik zmieni, i zostawia kopię z końcówką `.whipster.bak`. Codex poprosi o zaufanie nowym hookom w `/hooks`. Grok uruchamia hooki tylko w zaufanych folderach.

Aby zobaczyć działanie bez agenta, uruchom `npm run demo` w drugim terminalu.

## Bezpieczeństwo

- Whipster nie rusza myszką i nie czyta ekranu. Odpowiada przez hooki narzędzi, więc odpowiedź trafia tylko do sesji, która pytała.
- Na start zgody i bicz działają tylko w Claude Desktop. Możesz włączyć inne narzędzia i ograniczyć całość do wybranych folderów.
- Polecenia z operatorami powłoki, zmiennymi, cudzysłowami, ścieżkami spoza projektu lub nazwami plików z sekretami nigdy nie przechodzą automatycznie.
- Testy i lint z listy uruchamiają kod projektu. Usuń je z listy, jeśli projektowi nie ufasz.
- Na zgody w Twoich sesjach nie odpowiada żaden model AI, a treść poleceń dla agenta nie trafia do aplikacji. W Routerze o zmianach zrobionych w tle domyślnie decyduje prowadzący agent, a proste komendy sprawdzające ruszają bez pytania. Wybierz w zbiorniku siebie, aby decydować o jednym i drugim.
- Sam Whipster niczego nie wysyła. Przekazane zadania trafiają do agentów ze zbiornika, a ich treść i raporty są w `~/.whipster/tasks.json`.
- Gdy Whipster jest zamknięty albo nie odpowiesz w ciągu minuty, narzędzie pokaże zwykłe pytanie.
- Bicz przestaje działać po trzech użyciach na jedno polecenie, gdy agent zadaje pytanie, w trybie planowania i podczas pracy w tle. Nie obudzi sesji, która już stoi bezczynnie.

## Sprawdzenia

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Whipster to niezależny projekt, niepowiązany z Anthropic, OpenAI, xAI ani OpenCode.

## Licencja

[MIT](LICENSE)
