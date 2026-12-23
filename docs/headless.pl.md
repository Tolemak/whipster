# Uruchomienie bez okna

Na serwerze bez pulpitu uruchom Whipstera z `--headless`: bez ikony w zasobniku, panelu i powiadomień, a mostek i Router działają dalej. Nikt nie kliknie w panelu, więc prośba, która czekałaby tam na odpowiedź, jest od razu odrzucana, chyba że dopuszczają ją reguły (komendy z listy, pule, które nie pytają, zapamiętane sprawdzenia). Narzędzia z wyłączonymi zatwierdzeniami w Whipsterze dalej pytają we własnym oknie. Pula, w której to ty decydujesz o gotowych zmianach, czeka na ciebie bez końca, więc ustaw w niej decyzję agenta prowadzącego. Router ustaw w `~/.whipster/config.json`.

```sh
./Whipster.AppImage --headless --ozone-platform=headless
```

## Podłączenie narzędzi

Dodaj `--connect` z narzędziami do podłączenia: `claude`, `codex`, `grok` lub `opencode`, oddzielonymi przecinkami.

```sh
./Whipster.AppImage --headless --ozone-platform=headless --connect claude,codex
```

Opcja robi to samo co **Podłącz** i **Podłącz router** w panelu, ale bez pytania: dodaje hooki Whipstera do ustawień każdego narzędzia, np. `~/.claude/settings.json` i `~/.codex/hooks.json`, oraz uruchamia `claude mcp add` lub `codex mcp add`. Dotychczasowe ustawienia zostają, a ich kopia trafia obok do pliku `.whipster.bak`. Potem zacznij w narzędziu nową sesję.

- Narzędzia i Node.js 24 lub nowszy muszą być zainstalowane dla tego samego użytkownika i dostępne w `PATH` jego powłoki logowania.
- Podłączone już narzędzie zostaje bez zmian, więc opcja może zostać w usłudze na stałe.
- Gdy narzędzia nie da się podłączyć, powód jest w logu, a Whipster działa dalej i próbuje ponownie przy następnym starcie. Nieznana nazwa przerywa start.
- Opcja działa tylko razem z `--headless` i tylko wtedy, gdy Whipster jeszcze nie działa.

## Uruchomienie jako usługa

Zapisz to jako `~/.config/systemd/user/whipster.service`:

```ini
[Unit]
Description=Whipster

[Service]
ExecStart=/opt/Whipster.AppImage --headless --ozone-platform=headless --connect claude,codex
Restart=on-failure
RestartSec=10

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

## Sandbox w Ubuntu

Ubuntu 24.04 i nowsze, także 26.04, pozwala programowi tworzyć przestrzenie nazw użytkownika tylko wtedy, gdy zezwala na to profil AppArmor. Sandbox Chromium ich potrzebuje, więc bez profilu Whipster może nie wystartować. Zostaw sandbox włączony: nie dodawaj `--no-sandbox` i nie wyłączaj ograniczenia w całym systemie.

Zapisz to jako `/etc/apparmor.d/whipster`. Profil obejmuje tylko plik pod tą ścieżką, więc zmień ją, jeśli twój leży gdzie indziej:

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

Jeśli w logu jest informacja o braku `libfuse.so.2`, uruchom `sudo apt install libfuse2t64`.
