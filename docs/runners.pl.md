# Komendy w tle

[English version](runners.md) · [Router i ustawienia](router.pl.md)

Bez `check` i `output` agent tylko czyta. Z `output` może uruchamiać polecenia w projekcie i zapisywać wyniki we wskazanym folderze. Jeśli podasz `check`, Whipster tworzy osobny worktree Git i daje agentowi drugą próbę, gdy sprawdzenie się nie uda. Claude Code i Grok mają 80 tur na czytanie lub uruchamianie poleceń albo 200 na zmiany. Jeśli wyczerpią tury i zwrócą identyfikator sesji, Whipster wznawia ją raz na 40 tur, żeby agent dokończył pracę i napisał raport.

Odpowiedź widzisz jako zwykły tekst. Whipster sumuje tokeny z obu prób i wznowień. Dla Claude Code i Groka liczy wejście, wyjście i zapis do pamięci podręcznej, pomija odczyty z niej. Dla Codexa odczytuje `tokens used`. Jeśli agent nie podał zużycia, pozostaje ono nieznane.

## Własna komenda

W `~/.whipster/config.json` możesz zastąpić wbudowaną komendę dla `claude`, `codex`, `grok` lub `opencode`. Tak wygląda przykład z własnym skryptem.

```json
{
  "commands": {
    "codex": {
      "read": ["node", "/tools/worker.mjs", "read", "{folder}", "{run}", "{brief}"],
      "edit": ["node", "/tools/worker.mjs", "edit", "{folder}", "{run}", "{brief}", "{check}"],
      "report": ["summary", "log"]
    }
  }
}
```

Podaj zarówno `read`, jak i `edit`. Pierwszy element to program, kolejne to jego argumenty. Whipster uruchamia program w folderze zadania bez powłoki. Każdy z poniższych zapisów zajmuje cały argument.

- `{folder}` to folder zadania.
- `{run}` to unikalna nazwa uruchomienia, np. `whipster-1a2b3c4d`.
- `{output}` to ścieżka folderu wyników względem projektu dla opcjonalnej komendy `run`. Jeśli ją pominiesz, Whipster użyje wbudowanej komendy.
- `{model}` i `{effort}` wynikają z wybranego poziomu trudności. Whipster pomija każdą pustą wartość wraz z flagą bezpośrednio przed nią.
- `{brief}` to ścieżka do tymczasowego pliku z zadaniem. Odczytaj go przed zakończeniem programu.
- `{check}` to cała komenda sprawdzająca zmiany. Twój program sam tworzy osobny worktree, sprawdza zmiany i w razie potrzeby ponawia próbę. Zostaw tam zmiany do decyzji. Whipster nie może uruchomić `prepare` w worktree, który tworzy Twój program, więc zadania z tą komendą trafiają do innych agentów.

## Przekazywanie pracy dalej

Z wbudowanych komend przekazywać pracę potrafi tylko ta dla Claude Code: przy takim zadaniu Whipster dodatkowo pozwala na narzędzia Whipstera `list_agents`, `send_task`, `wait_for_result`, `read_change` i `decide_change`. Router musi być podłączony do Claude Code. Wbudowane komendy dla Codexa, Groka i OpenCode nie dają agentowi takiego dostępu do routera, więc Whipster odrzuca dla nich `delegate`. Przy własnej komendzie Whipster ufa, że ona to robi.

Przy zadaniu, które może przekazywać pracę dalej, Whipster ustawia w środowisku Twojej komendy `WHIPSTER_DELEGATE=1` i `WHIPSTER_RUN_TOKEN`. Komenda musi przekazać obie zmienne mostkowi MCP agenta i niczemu więcej: ani komendzie sprawdzającej, ani logom, plikom, raportom czy argumentom poleceń. Token działa tylko w tym uruchomieniu. Bez obu zmiennych mostek odrzuca każde wywołanie. Taki agent może wyświetlić listę agentów, przekazać dalej części zadania i czekać na ich raporty; ograniczenia opisuje [Router i ustawienia](router.pl.md#przekazywanie-pracy-dalej).

## Co wypisać

Na standardowe wyjście wypisz zwykły raport albo jeden obiekt JSON. Logi kieruj na wyjście błędów. Po sukcesie zwróć kod zero, po błędzie kod różny od zera.

```json
{
  "tokens": 1234,
  "stopReason": null,
  "tests": "pass",
  "limit": "",
  "worktree": "/runs/whipster-1a2b3c4d",
  "removed": false,
  "summary": "/runs/cart.md"
}
```

- `tokens` to suma tokenów z tego uruchomienia. Jeśli jej nie znasz, pomiń pole.
- `stopReason` ma wartość `null`, gdy agent skończył normalnie. Użyj `max-turns`, gdy zabrakło tur, `permission`, gdy zabrakło zgody, `limit`, gdy wyczerpał się limit konta, lub `timeout`, gdy minął czas. Zakładka Pulpit i raport MCP pokażą tę przyczynę także wtedy, gdy sprawdzenie się nie udało.
- `tests` mówi, czy sprawdzenie się udało (`pass`), nie udało (`fail`), nie mogło ruszyć (`not run`), czy go nie było (`none`). Zwróć `not run` z kodem wyjścia 0 i zapisanym raportem, gdy sprawdzenie nie mogło się zacząć, np. bo brakuje narzędzia; Whipster pokaże wtedy „sprawdzenie nie ruszyło”. Gdy nie masz pewności, zwróć `fail`. Przy błędzie niepusty tekst w `limit`, np. `do 17:00`, oznacza wyczerpanie limitu konta i ma pierwszeństwo przed `tests`. Bez `limit` i `stopReason`, gdy `tests` jest inne niż `fail`, Whipster szuka limitu tylko w ostatniej linii wyjścia błędów i tylko wtedy, gdy wygląda ona na błąd, np. `ERROR: usage limit reached` albo `HTTP 429 Too Many Requests`. Ostrzeżenie, że limit jest blisko, się nie liczy. Jeśli zostawiasz zmianę w worktree i podano komendę sprawdzającą, po udanym sprawdzeniu zwróć `pass` w polu `tests`. Sam kod wyjścia 0 nie wystarcza do przyjęcia zmiany. Jeśli program zwróci kod zero i zostawi taką zmianę bez `pass` lub `fail`, bez `stopReason` i bez pliku raportu z treścią, Whipster pokaże „brak raportu końcowego” zamiast nieudanego sprawdzenia. Worktree zostaje; zmiany nie można przyjąć, ale można ją odesłać do poprawy.
- `failedCheck` jest opcjonalne i opisuje nieudane sprawdzenie albo takie, które nie ruszyło: `{"step": "npm test", "code": 1, "signal": null, "timedOut": false, "output": "..."}`. Whipster ukrywa w nim sekrety i zostawia koniec wyjścia. Bez tego pola raport mówi, że Twoja komenda nie podała kroku, i pokazuje, jak się skończyła, oraz koniec jej wyjścia błędów.
- `worktree` to pełna ścieżka do osobnego worktree. Przy samym czytaniu pomiń to pole. Jeśli program usunął worktree, ustaw `removed` na `true`.
- `report` w konfiguracji podaje kolejność pól. Tu Whipster bierze pierwszą niepustą ścieżkę z `summary` lub `log`. Podawaj pełne ścieżki do plików UTF-8. Gdy pliku brakuje, jest pusty albo nie da się go odczytać, Whipster pokazuje to, co wypisał program. Agent, który zlecił zadanie, dostaje najwyżej około 8000 znaków, bez środkowej części. Tak skrócony raport kończy się ścieżką do pliku z całością, więc nie usuwaj tego pliku po zakończeniu.
