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
