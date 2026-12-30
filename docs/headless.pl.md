# Uruchomienie bez okna

Na serwerze bez pulpitu uruchom Whipstera z `--headless`: bez ikony w zasobniku, panelu i powiadomień systemowych, a mostek i Router działają dalej. Nikt nie kliknie w panelu, więc prośba, która czekałaby tam na odpowiedź, jest od razu odrzucana, chyba że dopuszczają ją reguły (komendy z listy, zbiorniki, które nie pytają, zapamiętane sprawdzenia). W zbiorniku, który nie pyta i w którym decyduje agent, zwykłe sprawdzenia działają, a odrzucane są tylko [niebezpieczne](router.pl.md#komendy-sprawdzające). Odmowa podaje słowo, które ją wywołało, i mówi, jak poprawić sprawdzenie, żeby agent mógł wysłać zadanie ponownie. Narzędzia, dla których zgody są w Whipsterze wyłączone, dalej pytają we własnym oknie. Gotowa zmiana w zbiorniku, w którym decydujesz Ty, czeka na Twoją decyzję, a bez panelu nie ma gdzie jej podjąć, więc ustaw w nim, że decyduje prowadzący. O tym, co czeka, może Ci powiedzieć [własna komenda](#powiadomienia-przez-własną-komendę). [Zadania odłożone na później](router.pl.md#zadania-odłożone-na-później) ruszają tu tylko same, więc zanim ich użyjesz, ustaw `routing.expiringHours`. Router ustaw w `~/.whipster/config.json`.

Na serwerze z Ubuntu 24.04 lub nowszym najpierw zainstaluj FUSE i biblioteki potrzebne do uruchomienia Electrona. Są potrzebne także bez środowiska graficznego. Bez GTK usługa kończy pracę z błędem `error while loading shared libraries: libgtk-3.so.0`.

```sh
sudo apt update
sudo apt install libfuse2t64 libgtk-3-0t64 libnss3 libasound2t64 libgbm1 libnotify4 libxss1 libxtst6 libatspi2.0-0t64 libsecret-1-0
```

```sh
./Whipster.AppImage --headless --ozone-platform=headless
```

## Podłączenie narzędzi

Dodaj `--connect` z narzędziami do podłączenia: `claude`, `codex`, `grok` lub `opencode`, oddzielonymi przecinkami.

```sh
./Whipster.AppImage --headless --ozone-platform=headless --connect claude,codex
```

Ta opcja działa jak **Podłącz** i **Podłącz router** w panelu. Nie pyta o zgodę. Whipster dodaje hooki do plików ustawień, np. `~/.claude/settings.json` i `~/.codex/hooks.json`. Zachowuje dotychczasowe ustawienia. Przed zmianą istniejącego pliku zapisuje obok jego kopię z końcówką `.whipster.bak`. W przypadku OpenCode kopiuje wtyczkę bez tworzenia kopii zapasowej. Dla Claude i Codex uruchamia odpowiednio `claude mcp add` lub `codex mcp add`. Potem zacznij w narzędziu nową sesję.

- Narzędzia i Node.js 24 lub nowszy muszą być zainstalowane dla tego samego użytkownika i dostępne w `PATH` jego powłoki logowania.
- Podłączone już narzędzie zostaje bez zmian, więc opcja może zostać w usłudze na stałe.
- Gdy narzędzia nie da się podłączyć, powód jest w logu, a Whipster działa dalej i próbuje ponownie przy następnym starcie. Nieznana nazwa przerywa start.
- Opcja działa tylko razem z `--headless` i tylko wtedy, gdy Whipster jeszcze nie działa.

## Powiadomienia przez własną komendę

Whipster może przekazać każde powiadomienie Twojej komendzie, a ona wyśle je dalej, np. na telefon. Działa to bez okna i z oknem, także gdy panel jest na wierzchu. Jest wyłączone, dopóki nie dodasz `notify` do `~/.whipster/config.json`:

```json
{
  "notify": ["/home/me/bin/whipster-notice"]
}
```

Wartość to lista: program i jego argumenty. Whipster uruchamia go bez powłoki, więc potoki i zmienne umieść w skrypcie. W Windows program musi być plikiem `.exe` lub `.com`. Przy każdym powiadomieniu komenda dostaje na standardowe wejście jeden obiekt JSON:

```json
{ "title": "Whipster", "text": "shop: Sesja czeka na Ciebie", "kind": "waiting" }
```

Przykładowy skrypt, który wysyła tekst na serwer [ntfy](https://ntfy.sh):

```sh
#!/bin/sh
jq -r .text | curl -fsS --data-binary @- https://ntfy.example.com/whipster
```

- `text` zawiera projekt, a gdy folder nie jest w repozytorium Git, nazwę narzędzia, oraz to, co czeka. Nigdy nie zawiera treści zadania, komendy, ścieżki ani uwag.
- `kind` to `approval`, `waiting`, `limit`, `limit-back`, `error`, `silence`, `change`, `report` albo `reminder`. [Przewodnik](guide.pl.md#co-robi) mówi, kiedy które przychodzi.
- Komenda ma 10 sekund, potem Whipster ją kończy. Naraz działa jedna, a czeka do 20 powiadomień. Gdy jest ich więcej, najstarsze przepadają.
- Gdy komenda się kończy, Whipster kończy też to, co skrypt zostawił w tle, więc niech skrypt poczeka na program, który ma dojść do końca, np. odtwarzacz dźwięku. Program, który opuści grupę procesów, np. przez `setsid`, działa dalej. W Windows Whipster nie znajdzie takich programów po zakończeniu skryptu, więc działają dalej: niech skrypt na nie też poczeka.
- Nieudane powiadomienie nie jest ponawiane. Log podaje każdą przyczynę błędu raz.

## Uruchomienie jako usługa

Zapisz to jako `~/.config/systemd/user/whipster.service`:

```ini
[Unit]
Description=Whipster

[Service]
ExecStart=/opt/Whipster.AppImage --headless --ozone-platform=headless --connect claude,codex
Restart=on-failure
RestartSec=10
KillMode=mixed

[Install]
WantedBy=default.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now whipster
loginctl enable-linger
journalctl --user -u whipster
```

Dzięki `enable-linger` usługa działa także wtedy, gdy nikt nie jest zalogowany. Ostatnia komenda pokazuje log.

Dzięki `KillMode=mixed` sygnał zatrzymania dostaje tylko Whipster i sam zatrzymuje swoich agentów, więc [zadania w tle toczą się dalej po restarcie](router.pl.md#gdy-whipster-uruchamia-się-ponownie). Bez tej linii systemd zatrzymuje agentów w tej samej chwili, a Whipster może uznać to za ich błąd. Dodaj ją do usługi utworzonej wcześniej.

## Sandbox w Ubuntu

Ubuntu 24.04 i nowsze, także 26.04, pozwala programowi tworzyć przestrzenie nazw użytkownika tylko wtedy, gdy zezwala na to profil AppArmor. Sandbox Chromium ich potrzebuje, więc bez profilu AppImage sam dodaje `--no-sandbox` i działa bez tej ochrony. Zostaw sandbox włączony: nie dodawaj `--no-sandbox` i nie wyłączaj ograniczenia w całym systemie.

Zapisz to jako `/etc/apparmor.d/whipster`. Profil obejmuje tylko plik pod tą ścieżką, więc zmień ją, jeśli Twój leży gdzie indziej:

```apparmor
abi <abi/4.0>,
include <tunables/global>

profile whipster /opt/Whipster.AppImage flags=(unconfined) {
  userns,
}
```

Profil dodaje tylko `userns`, a `flags=(unconfined)` znaczy, że poza tym w niczym nie ogranicza Whipstera. Programy uruchamiane przez Whipstera dostają to samo pozwolenie. Tylko root powinien móc podmienić plik, bo pozwolenie dostanie każdy program pod tą ścieżką:

```sh
sudo chown root:root /opt/Whipster.AppImage
sudo chmod 755 /opt/Whipster.AppImage
sudo apparmor_parser -r /etc/apparmor.d/whipster
systemctl --user restart whipster
```

System wczytuje profil ponownie przy każdym starcie. Aby go sprawdzić:

```sh
sysctl kernel.apparmor_restrict_unprivileged_userns
sudo grep '^whipster ' /sys/kernel/security/apparmor/profiles
pgrep -af -- --type=zygote
grep NSpid /proc/PID/status
sudo journalctl -k --grep userns_create
```

- Pierwsza komenda wypisuje `1`, gdy ograniczenie jest włączone.
- Druga wypisuje `whipster (unconfined)`, gdy profil jest wczytany.
- Trzecia pokazuje procesy pomocnicze Chromium. Żaden nie może mieć `--no-sandbox`. Numer tego bez `--no-zygote-sandbox` wstaw zamiast `PID`: dwie lub więcej liczb po `NSpid` oznaczają, że sandbox działa.
- Ostatnia pokazuje, czego AppArmor odmówił. Nie powinno być nowych wierszy o Whipsterze.
