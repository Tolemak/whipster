# Router i ustawienia

[English version](router.md)

![Zbiorniki na zadania z agentami w kolejności i ich limitami](router.png)

W zakładce **Router** tworzysz zbiorniki na zadania, np. testy, przegląd albo własne „Duże refaktory”, i wrzucasz do nich agentów. Zakładka **Połączenia** proponuje rozsądny układ z podłączonych narzędzi.

- Zadanie dostaje jeden agent ze zbiornika. W domyślnym trybie **inteligentnie** pierwszy jest wolny agent, któremu zostało najwięcej limitu, z poprawką na to, jak radził sobie w tym zbiorniku przez ostatnie 30 dni. Możesz też wybrać sam limit albo własną kolejność.
- Gdy agent zawiedzie lub skończy mu się limit, zadanie przejmuje następny ze zbiornika, a raport o tym mówi. Każdy agent prowadzi w tle do trzech zadań naraz w jednym folderze; kolejne czekają w kolejce i ruszają, gdy któreś się skończy.
- **W tle**: Whipster sam uruchamia agenta. Bez komendy sprawdzającej agent może tylko czytać. Z komendą pracuje w osobnym worktree Gita, Whipster uruchamia sprawdzenie, a po błędzie daje agentowi jeszcze jedną próbę. Niczego nie commituje za Ciebie.
- **Decyzje**: gotowa zmiana, która przeszła sprawdzenie, czeka na decyzję: przyjęcie, odesłanie z uwagami (najwyżej dwa razy) albo odrzucenie. Domyślnie decyduje agent, który przekazał zadanie, zwykle prowadzący. Dla każdego zbiornika możesz wybrać innego agenta albo siebie. Przyjęta zmiana trafia do folderu projektu bez commita i tylko wtedy, gdy pasuje. Odrzucona zostaje jako plik patch.
- **Modele**: w zbiorniku w tle ustawiasz model i wysiłek dla każdego agenta oraz dla zadań lekkich, standardowych i trudnych. Prowadzący podaje trudność w `send_task`; trudne wymaga uzasadnienia, które widzisz przy zatwierdzaniu. Bez trudności agent dostaje ustawienie standardowe albo swoje domyślne. Wysiłek dla trudności bez Twojego ustawienia: low, medium, high.
- **W otwartej sesji**: zadanie trafia do sesji otwartej w tym samym folderze i rusza, gdy agent skończy turę.
- Dla każdego zbiornika wybierasz, czy Whipster ma pytać o zgodę przed przekazaniem. Gdy o zmianach decydujesz Ty, zatwierdzasz też każdą komendę sprawdzającą, raz na folder; zapamiętane są w **Ustawieniach**. Gdy decyduje agent, proste komendy znanych narzędzi do budowania i testów, np. `npm ci && npm test`, ruszają bez pytania. Whipster pyta o inne programy, słowa takie jak `deploy` czy `publish`, komendy pobierające pakiet po nazwie, np. `npm install left-pad`, instalacje globalne, inną składnię powłoki, ścieżki spoza projektu i nazwy plików z sekretami. Komenda sprawdzająca uruchamia kod projektu z Twoimi uprawnieniami.
- Jeden agent zleca pracę. Pozostali mogą przekazać dalej część otrzymanego zadania tylko wtedy, gdy zbiornik na to pozwala, najwyżej trzy kroki w głąb.
- Agent pracujący w folderze z wieloma projektami może skierować zadanie do jednego z nich albo do worktree Gita repozytorium z tego folderu, gdziekolwiek ten worktree leży.
- **Podagenci**: gdy prowadzący chce uruchomić własnego podagenta, a któryś zbiornik może teraz wziąć pracę, Whipster go zatrzymuje i każe użyć `send_task`. Podagent rusza normalnie, gdy router jest wyłączony lub nie działa w tej sesji, nikt nie jest wolny albo od Twojego ostatniego polecenia jakieś zadanie się nie udało lub zostało odrzucone. Rodzaje wpisane w **Ustawieniach**, np. `browser`, ruszają zawsze. `Workflow` w Claude Code jest zatrzymywany tak samo.
- W zakładce Router zatrzymasz zadanie w tle, przeczytasz raport i zdecydujesz o zmianie. **Wyniki** pokazują ukończone zadania, przyjęte zmiany, typowy czas i tokeny dla agentów i zbiorników oraz to, jak często Whipster Cię pytał.
- Zadania i raporty są w `~/.whipster/tasks.json`, więc przetrwają restart. Zadanie, które trwało przy zamknięciu Whipstera, jest oznaczone jako nieukończone. Zmiany czekające na decyzję zostają aż do decyzji, nieprzeczytane raporty 7 dni, a inne zadania, dopóki są wśród ostatnich 30. Wyniki obejmują ostatnie 31 dni.

Agenci łączą się z routerem przez MCP i mają narzędzia `list_agents`, `send_task`, `wait_for_result`, `decide_change`, `wait_for_task` i `finish_task`. Wybierz **Podłącz router** przy narzędziu i zacznij w nim nową sesję.

Kontrola podagentów korzysta z hooka `PreToolUse` w Claude Code, Codeksie i Groku. Dla OpenCode Whipster jeszcze jej nie ma. Whipster przy starcie sam aktualizuje hooki podłączonych narzędzi. W Codeksie sprawdzani są też podagenci podagentów, bo jego hook nie mówi, kto pyta.

Sprawdzone z prawdziwymi narzędziami: Claude Code przekazał zadanie Codexowi w tle, ze zgodą, osobnym worktree, sprawdzeniem i raportem. Przekazanie do otwartej sesji sprawdzono z prawdziwym Claude Code i symulowanym Codexem. Grok, OpenCode i Claude Code jako wykonawcy w tle nie były jeszcze próbowane.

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

Gdy w pliku jest błąd, działają poprzednie ustawienia, a apka pokazuje, co jest nie tak. W `commands` możesz zastąpić wbudowany sposób uruchamiania agenta w tle własną komendą. Wtedy to ona robi worktree i sprawdzenie. Jeśli wypisze jeden obiekt JSON, Whipster odczyta z niego `worktree`, `tokens`, `limit`, `tests` i `removed`.
