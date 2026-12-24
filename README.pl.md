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
| Linux x64 | `Whipster-<wersja>-linux-x86_64.AppImage` | ⚠️ eksperymentalny: działa [bez okna](docs/headless.pl.md) na Ubuntu 26.04, panel niesprawdzony |

Instalatory nie są podpisane: zobacz, [co zrobić przy pierwszym uruchomieniu](docs/release.pl.md#ostrzeżenia-przy-pierwszym-uruchomieniu). Hooki potrzebują Node.js 24 lub nowszego w `PATH`. Do uruchomienia ze źródeł potrzebujesz Node.js 26 lub nowszego:

```sh
npm ci
npm start
```

Potem wybierz w panelu **Podłącz** przy narzędziu: [pierwsze uruchomienie](docs/guide.pl.md#pierwsze-uruchomienie).

## Co robi

- Pokazuje sesje Twoich agentów w jednym panelu.
- Zatwierdza polecenia z listy i odczyty w projekcie. Inne prośby czekają na Twoje kliknięcie. Grok nie ma zgód.
- Odsyła agenta do pracy, gdy kończy turę, a w planie zostały otwarte kroki.
- Przekazuje zadania między agentami i pokazuje, ile limitu zostało w abonamentach.

Na start zgody i bicz działają tylko w Claude Desktop. Bicz jest potwierdzony w prawdziwej sesji Claude Code w aplikacji desktopowej, reszta na symulowanych zdarzeniach.

## Dokumentacja

| Strona | Co w niej jest |
| --- | --- |
| [Przewodnik](docs/guide.pl.md) | pierwsze uruchomienie, funkcje, obsługiwane narzędzia, bezpieczeństwo, usuwanie |
| [Router i ustawienia](docs/router.pl.md) | zbiorniki, plik konfiguracji, role, kiedy bicz przestaje |
| [Komendy w tle](docs/runners.pl.md) | własne komendy dla agentów |
| [Zużycie](docs/usage.pl.md) | limity i szacowany koszt |
| [Uruchomienie bez okna](docs/headless.pl.md) | serwer bez pulpitu |
| [Bezpieczeństwo](SECURITY.md) (po angielsku) | model zagrożeń, dane i sieć |
| [Wydanie](docs/release.pl.md) | ostrzeżenia przy starcie, sprawdzenie pobranego pliku |
| [Współpraca](CONTRIBUTING.md) (po angielsku) | przygotowanie, sprawdzenia, testy |
| [Zmiany](CHANGELOG.md) (po angielsku) | co się zmieniło |

## Licencja

[MIT](LICENSE)
