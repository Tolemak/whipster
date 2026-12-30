# Whipster

[![CI](https://github.com/Tolemak/whipster/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Tolemak/whipster/actions/workflows/ci.yml) [![Najnowsze wydanie](https://img.shields.io/github/v/release/Tolemak/whipster?label=wydanie)](https://github.com/Tolemak/whipster/releases/latest)

[English version](README.md)

Gdy naraz działa kilku agentów AI do programowania, łatwo przeoczyć tego, który stanął i o coś pyta. Whipster pokazuje w jednym panelu sesje z Claude Code, Codexa, Groka i OpenCode: która pracuje, a która czeka na Ciebie.

Umie też zatwierdzać polecenia z listy i odsyłać agenta do pracy, gdy kończy, a w planie zostały otwarte kroki. To drugie to bicz, a strzela z niego pikselowa kotodziewczynka.

![Zakładka Pulpit: polecenie czeka na zgodę albo odmowę, niżej jedna sesja czeka na Ciebie, a druga pracuje](docs/approval.png)

Zakładka Pulpit z przykładowymi danymi, w wersji angielskiej. Jest też [krótki film](docs/demo.mp4) z wczesnej wersji, sprzed 0.1.0.

## Instalacja

Potrzebujesz **Node.js 24+ w `PATH`**, także przy instalatorze: działają na nim hooki, które łączą Whipstera z agentami.

Pobierz plik dla swojego systemu z [najnowszego wydania](https://github.com/Tolemak/whipster/releases/latest):

| System | Plik | Stan |
| --- | --- | --- |
| Windows 10/11 x64 | `Whipster-<wersja>-win-x64.exe` | ✅ zbudowany i uruchomiony na Windows 11 |
| macOS, Apple silicon / Intel | `Whipster-<wersja>-mac-arm64.dmg` / `-mac-x64.dmg` | ⚠️ eksperymentalny, niesprawdzony na prawdziwym komputerze |
| Linux x64 | `Whipster-<wersja>-linux-x86_64.AppImage` | ⚠️ eksperymentalny: działa [bez okna](docs/headless.pl.md) na Ubuntu 26.04, panel niesprawdzony |

Instalatory nie są podpisane: zobacz, [co zrobić przy pierwszym uruchomieniu](docs/release.pl.md#ostrzeżenia-przy-pierwszym-uruchomieniu).

Do uruchomienia ze źródeł potrzebujesz Node.js 26 lub nowszego:

```sh
npm ci
npm start
```

## Pierwsza sesja

1. Uruchom Whipstera. Panel otworzy się sam. Po starcie razem z systemem czeka w zasobniku: kliknij ikonę.
2. W **Ustawieniach**, w części **Połączenia**, wybierz **Podłącz** przy swoim narzędziu i potwierdź.
3. Zacznij w tym narzędziu nową sesję i wyślij polecenie. Codex poprosi o zaufanie nowym hookom w `/hooks`; Grok uruchamia hooki tylko w zaufanych folderach.
4. Otwórz **Pulpit**. Sesja jest w części **Pracuje**, dopóki nie skończy tury.

Na start zgody i bicz działają tylko w Claude Desktop. Dla innych narzędzi, także dla Claude Code w terminalu, zaznacz **Obsługuj zgody** i **Używaj bicza** w **Ustawieniach**, w części **Zgody i bicz**. Grok nie ma zgód.

Żeby wypróbować Whipstera bez agenta, potrzebujesz źródeł: uruchom `npm ci` i `npm run demo`. Pokaz trwa 60 sekund, z wymyślonymi agentami i w folderze tymczasowym.

## Co robi

- Pokazuje sesje Twoich agentów w jednym panelu.
- Zatwierdza polecenia z listy i odczyty w projekcie. Inne prośby czekają na Twoje kliknięcie.
- Odsyła agenta do pracy, gdy kończy turę, a w planie zostały otwarte kroki.
- Przekazuje zadania między agentami i pokazuje, ile limitu zostało w abonamentach.

Sprawdzone dotąd z prawdziwymi narzędziami:

- Claude Code przekazał zadanie Codexowi w tle, ze zgodą, osobnym worktree, sprawdzeniem i raportem.
- Bicz odesłał do pracy prawdziwą sesję Claude Code w aplikacji desktopowej.
- Whipster działał bez okna na Ubuntu 26.04, z Claude Code i Codexem jako wykonawcami w tle.
- Zadanie trafiło do otwartej sesji przy prawdziwym Claude Code i symulowanym Codeksie.

Grok i OpenCode jako wykonawcy w tle nie były jeszcze próbowane. Resztę sprawdzono na symulowanych zdarzeniach.

Whipster to niezależny projekt, niepowiązany z Anthropic, OpenAI, xAI ani OpenCode. Zadania w tle uruchamiają Twoje własne narzędzia agentów, na Twoim logowaniu, i zużywają Twoje limity. Sprawdź w regulaminie dostawcy zasady automatycznego użycia.

## Jak jest zbudowany

TypeScript, Electron jako aplikacja i React w panelu. `npm test` kończy się błędem, gdy pokrycie linii, funkcji, gałęzi lub instrukcji spadnie poniżej 80%; kilka plików, które uruchamiają aplikację i jej okna, się nie liczy. Czemu Whipster ufa i co zostaje otwarte, opisuje [model zagrożeń](SECURITY.md#threat-model) (po angielsku).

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
