# Router i ustawienia

[English version](router.md)

![Zbiorniki na zadania z agentami w kolejności i ich limitami](router.png)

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
