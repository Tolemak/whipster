# Uruchomienie bez okna

Na serwerze bez pulpitu uruchom Whipstera z `--headless`: bez ikony w zasobniku, panelu i powiadomień, a mostek i Router działają dalej. Nikt nie kliknie w panelu, więc prośba, która czekałaby tam na odpowiedź, jest od razu odrzucana, chyba że dopuszczają ją reguły (komendy z listy, pule, które nie pytają, zapamiętane sprawdzenia). Narzędzia z wyłączonymi zatwierdzeniami w Whipsterze dalej pytają we własnym oknie. Pula, w której to ty decydujesz o gotowych zmianach, czeka na ciebie bez końca, więc ustaw w niej decyzję agenta prowadzącego. Narzędzia podłącz wcześniej w panelu, w środowisku graficznym tego samego użytkownika. Router możesz ustawić też w `~/.whipster/config.json`.

```sh
./Whipster.AppImage --headless --ozone-platform=headless
```

Jako usługa użytkownika: `ExecStart=/opt/Whipster.AppImage --headless --ozone-platform=headless` z `Restart=on-failure` w `~/.config/systemd/user/whipster.service`, potem `loginctl enable-linger` dla tego użytkownika.
