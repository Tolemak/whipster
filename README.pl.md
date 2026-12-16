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

W zakładce **Router** tworzysz zbiorniki na zadania, np. testy, przegląd albo własne „Duże refaktory”, i wrzucasz do nich agentów. Zakładka **Połączenia** proponuje rozsądny układ z podłączonych narzędzi.

- Zadanie dostaje pierwszy agent w zbiorniku, który ma limit. Kolejność ustalasz sam albo pierwszy jest ten, komu zostało najwięcej limitu.
- **W tle**: Whipster sam uruchamia agenta. Bez komendy sprawdzającej agent może tylko czytać. Z komendą pracuje w osobnym worktree Gita, Whipster uruchamia sprawdzenie, a po błędzie daje agentowi jeszcze jedną próbę. Niczego nie commituje ani nie scala za Ciebie.
- **W otwartej sesji**: zadanie trafia do sesji otwartej w tym samym folderze i rusza, gdy agent skończy turę.
- Dla każdego zbiornika wybierasz, czy Whipster ma pytać o zgodę przed przekazaniem. Komendę sprawdzającą dla pracy w tle zawsze zatwierdzasz.
- Jeden agent zleca pracę. Pozostali mogą przekazać dalej część otrzymanego zadania tylko wtedy, gdy zbiornik na to pozwala, najwyżej trzy kroki w głąb.
- Agent pracujący w folderze z wieloma projektami może skierować zadanie do jednego z nich.
- **Podagenci**: gdy prowadzący chce uruchomić własnego podagenta, a któryś zbiornik może teraz wziąć pracę, Whipster go zatrzymuje i każe użyć `send_task`. Podagent rusza normalnie, gdy router jest wyłączony lub nie działa w tej sesji, nikt nie jest wolny albo od Twojego ostatniego polecenia jakieś zadanie się nie udało lub zostało odrzucone. Rodzaje wpisane w **Ustawieniach**, np. `browser`, ruszają zawsze. `Workflow` w Claude Code nie jest zatrzymywany.
- Zadanie w tle możesz zatrzymać, a raport przeczytać w zakładce Router.

Agenci łączą się z routerem przez MCP i mają narzędzia `list_agents`, `send_task`, `wait_for_result`, `wait_for_task` i `finish_task`. Wybierz **Podłącz router** przy narzędziu i zacznij w nim nową sesję.

Kontrola podagentów korzysta z hooka `PreToolUse` w Claude Code, Codeksie i Groku. Dla OpenCode Whipster jeszcze jej nie ma. Jeśli narzędzie było podłączone we wcześniejszej wersji, odłącz je i podłącz ponownie. W Codeksie sprawdzani są też podagenci podagentów, bo jego hook nie mówi, kto pyta.

Sprawdzone z prawdziwymi narzędziami: Claude Code przekazał zadanie Codexowi w tle, ze zgodą, osobnym worktree, sprawdzeniem i raportem. Przekazanie do otwartej sesji sprawdzono z prawdziwym Claude Code i symulowanym Codexem. Grok, OpenCode i Claude Code jako wykonawcy w tle nie były jeszcze próbowane.

## Zużycie

![Limity kont i koszt dzienny (dane przykładowe)](docs/usage.png)

Zakładka **Zużycie** pokazuje, ile zostało z każdego abonamentu i ile już poszło.

- Claude Code, Codex i Grok same podają limity. Whipster co 5 minut pyta o nie same narzędzia, a haseł ani tokenów nie czyta.
- OpenCode nie udostępnia limitu, więc wpisujesz go ręcznie.
- Tokeny są liczone z logów Claude Code i Codexa na tym komputerze. Sumy dzienne zostają nawet po usunięciu logów.
- Koszt to szacunek według cennika API pobieranego z [models.dev](https://models.dev), a nie kwota z abonamentu.

## Jeden plik ustawień

Wszystko, co ustawiasz w apce, jest w `~/.whipster/config.json`. Otworzysz go z zakładki **Ustawienia**. Zapisane zmiany działają od razu, a edytory znające JSON Schema podpowiadają nazwy.

```json
{
  "$schema": "./config.schema.json",
  "settings": { "maxWhips": 3, "sound": false },
  "routing": {
    "active": "My project",
    "flows": [
      {
        "name": "My project",
        "main": "claude-desktop",
        "pools": [
          { "name": "tests", "providers": ["codex", "grok"], "pick": "limit", "background": true },
          { "name": "review", "providers": ["codex"], "background": true, "ask": false }
        ]
      }
    ]
  }
}
```

Gdy w pliku jest błąd, działają poprzednie ustawienia, a apka pokazuje, co jest nie tak. W `commands` możesz zastąpić wbudowany sposób uruchamiania agenta w tle własną komendą.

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
- Decyzji nie podejmuje żaden model AI i nic nie opuszcza komputera. Treść poleceń dla agenta nie trafia do aplikacji.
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
