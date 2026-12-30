# Zużycie

[English version](usage.md) · [↑ README](../README.pl.md)

![Limity kont i koszt dzienny (dane przykładowe)](usage.png)

Zakładka **Zużycie i wyniki** pokazuje, ile zostało z każdego abonamentu i ile już poszło. Niżej są [wyniki routera](router.pl.md).

- Claude Code, Codex i Grok same podają limity. Whipster co 5 minut pyta o nie same narzędzia, a haseł ani tokenów nie czyta. Pod limitami widać, jak stary jest odczyt. Gdy narzędzie przestaje odpowiadać, ostatni odczyt zostaje widoczny do odnowienia limitu, a gdy czas odnowienia nie jest znany, do nowego odczytu. Po 20 minutach bez nowego odczytu router uznaje ten limit za nieznany albo bierze wartość wpisaną przez Ciebie w ostatnich 24 godzinach.
- OpenCode nie udostępnia limitu, więc wpisujesz go ręcznie.
- Przy limitach ustawiasz, kiedy router oszczędza agenta, a kiedy używa go najpierw ([wszystkie zasady](router.pl.md)):
  - **Pomijaj, gdy zostało najwyżej (%)**, domyślnie 10: agent, któremu zostało najwyżej tyle, jest pomijany.
  - **Rezerwa tygodniowa (%)** (jeszcze nie w 0.2.0) dla Claude Code, Codexa i Groka, domyślnie pusta: agent, któremu zostało najwyżej tyle, jest ostatni, a limit tygodniowy, w Groku także miesięczny, blokuje go dopiero przy 0%.
  - **Najpierw zużyj limit, który odnowi się w ciągu (h)** (jeszcze nie w 0.2.0), domyślnie 0 = wyłączone: zbiorniki „inteligentnie” wolą agenta, którego limit tygodniowy, w Groku także miesięczny, odnowi się tak szybko, a zostało co najmniej 30%, i same ruszają [zadania odłożone na później](router.pl.md#zadania-odłożone-na-później).
- Tokeny są liczone z logów Claude Code i Codexa na tym komputerze. Sumy dzienne zostają nawet po usunięciu logów. Jeśli używasz cc-switch, czytana jest też jego lokalna baza.
- Koszt to szacunek według cennika API pobieranego raz na dobę z [models.dev](https://models.dev), a nie kwota z abonamentu.
