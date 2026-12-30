# Wydanie

[English version](release.md) · [↑ README](../README.pl.md)

Tag zaczynający się od `v` uruchamia [workflow wydania](../.github/workflows/release.yml). Buduje on instalatory i tworzy szkic wydania. Tag jest publiczny od razu, a instalatory dopiero po opublikowaniu szkicu.

W przykładach jest wersja `0.2.0`.

## Przed tagiem

1. Ustaw tę samą wersję w `package.json`, `package-lock.json`, `electron/usage.ts` i `bridge/whipster-mcp.mjs`. Nazwy plików biorą się z `package.json`, a tytuł wydania z tagu. Workflow ich nie porównuje.
2. W [CHANGELOG.md](../CHANGELOG.md) zamień „Unreleased” na wersję i datę.
3. Uruchom sprawdzenia. Workflow wydania nie uruchamia lintu ani testów.

   ```sh
   npm ci
   npm run lint
   npm run typecheck
   npm test
   ```

4. Zbuduj instalator dla swojego systemu i uruchom raz aplikację. W Windows:

   ```sh
   npm run package
   node scripts/smoke.mjs release/win-unpacked/Whipster.exe
   ```

   Ten test używa tymczasowego folderu na dane. W Windows i macOS spakowana aplikacja i tak ustawia swój start razem z systemem, z folderu `release`. Uruchom potem zainstalowanego Whipstera, żeby przywrócił własny wpis, albo usuń wpis w ustawieniach systemu.

5. Scal zmiany do `main` i poczekaj, aż CI tam przejdzie.
6. Aby sprawdzić Linuksa bez wydania, uruchom ręcznie workflow [Linux build](../.github/workflows/linux-build.yml). Uruchamia AppImage bez ekranu i z włączonym sandboxem, a plik z sumą kontrolną przechowuje 7 dni.

## Tag

```sh
git switch main
git pull --ff-only
git tag -a v0.2.0 -m "Whipster 0.2.0"
git push origin v0.2.0
```

Workflow buduje aplikację w Windows, macOS i Linuksie i każdą raz uruchamia. W macOS uruchamia tylko wersję dla Apple silicon. Gdy jeden system zawiedzie, szkic nie powstaje.

Przy chwilowej awarii uruchom ponownie nieudane zadania. Jeśli trzeba zmienić kod, usuń tag i ewentualny szkic, popraw `main` i dodaj tag jeszcze raz. Nigdy nie przesuwaj tagu opublikowanego wydania: zrób nową wersję.

## Szkic

Powinien mieć pięć plików:

| Plik | Dla kogo |
| --- | --- |
| `Whipster-0.2.0-win-x64.exe` | Windows x64 |
| `Whipster-0.2.0-mac-arm64.dmg` | macOS, Apple silicon |
| `Whipster-0.2.0-mac-x64.dmg` | macOS, Intel |
| `Whipster-0.2.0-linux-x86_64.AppImage` | Linux x64 |
| `SHA256SUMS.txt` | sumy kontrolne czterech plików powyżej |

GitHub dodaje archiwa ze źródłami i pisze opis na podstawie scalonych pull requestów. Przed publikacją:

1. Sprawdź, czy `SHA256SUMS.txt` ma cztery wiersze i nie wymienia samego siebie.
2. Pobierz instalator, [sprawdź go](#sprawdzenie-pobranego-pliku), zainstaluj i uruchom.
3. Zastąp opis sekcją z changelogu. Napisz, które systemy sprawdzono na prawdziwym komputerze.
4. Dodaj ostrzeżenia opisane niżej i opublikuj wydanie.

## Ostrzeżenia przy pierwszym uruchomieniu

Instalatory nie mają podpisu znanego wydawcy, więc każdy system reaguje po swojemu. Sprawdź plik, zanim pominiesz ostrzeżenie.

- **Windows**: SmartScreen może zatrzymać instalator. Wybierz **Więcej informacji**, potem **Uruchom mimo to**.
- **macOS**: pierwsze uruchomienie jest zablokowane. Otwórz aplikację raz, potem wejdź w **Ustawienia systemowe → Prywatność i ochrona** i wybierz **Otwórz mimo to**. Aplikacja ma tylko podpis ad hoc, bez konta deweloperskiego Apple.
- **Linux**: zwykle nie ma ostrzeżenia. Nadaj plikowi prawo uruchamiania: `chmod +x Whipster-0.2.0-linux-x86_64.AppImage`. Jeśli system blokuje sandbox Chromium, jak nowsze wersje Ubuntu, aplikacja działa bez niego: dodaj [profil AppArmor](headless.pl.md#sandbox-w-ubuntu).

## Licencje

Aplikacja ma w folderze zasobów dwa pliki z licencjami: `LICENSE` dla Whipstera i `licenses.md` dla bibliotek w panelu, np. Reacta.

- **Windows**: `resources` w folderze, w którym jest zainstalowany Whipster.
- **macOS**: `Whipster.app/Contents/Resources`. W Finderze kliknij aplikację prawym przyciskiem i wybierz **Pokaż zawartość pakietu**.
- **Linux**: `resources` wewnątrz AppImage. `./Whipster-0.2.0-linux-x86_64.AppImage --appimage-extract` rozpakowuje go do `squashfs-root/resources`.

## Sprawdzenie pobranego pliku

Pobierz instalator i `SHA256SUMS.txt` z tego samego wydania do jednego folderu.

Windows, w PowerShellu:

```powershell
Get-FileHash .\Whipster-0.2.0-win-x64.exe -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

macOS:

```sh
shasum -a 256 Whipster-0.2.0-mac-arm64.dmg
cat SHA256SUMS.txt
```

Porównaj wynik z wierszem swojego pliku. Wielkość liter nie ma znaczenia.

Linux:

```sh
sha256sum --ignore-missing -c SHA256SUMS.txt
```

Polecenie powinno wypisać nazwę pliku i `OK` (lub `DOBRZE`, gdy system jest po polsku).

Gdy sumy się różnią, usuń plik i pobierz go jeszcze raz. Zgodna suma znaczy, że to plik z tego wydania. Nie dowodzi, kto go zrobił, bo sumy są na tej samej stronie.
