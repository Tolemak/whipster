# Zużycie

[English version](usage.md) · [↑ README](../README.pl.md)

![Limity kont i koszt dzienny (dane przykładowe)](usage.png)

Zakładka **Zużycie i wyniki** pokazuje, ile zostało z każdego abonamentu i ile już poszło. Niżej są [wyniki routera](router.pl.md).

- Claude Code, Codex i Grok same podają limity. Whipster co 5 minut pyta o nie same narzędzia, a haseł ani tokenów nie czyta.
- OpenCode nie udostępnia limitu, więc wpisujesz go ręcznie.
- Tokeny są liczone z logów Claude Code i Codexa na tym komputerze. Sumy dzienne zostają nawet po usunięciu logów. Jeśli używasz cc-switch, czytana jest też jego lokalna baza.
- Koszt to szacunek według cennika API pobieranego raz na dobę z [models.dev](https://models.dev), a nie kwota z abonamentu.
