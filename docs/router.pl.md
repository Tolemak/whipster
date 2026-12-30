# Router i ustawienia

[English version](router.md)

![Zbiorniki na zadania z agentami w kolejności i ich limitami](router.png)

W zakładce **Router** tworzysz zbiorniki na zadania, np. testy, przegląd albo własne „Duże refaktory”, i wrzucasz do nich agentów. Zakładka proponuje też rozsądny układ z narzędzi podłączonych w **Ustawieniach**. Przekazane zadania i zmiany do decyzji są w zakładce **Pulpit**.

- **Domyślny route**: każdy przebieg ma też zbiornik bez specjalizacji, `any` (w apce „dowolne”). Bierze dowolną pracę: zadania bez rodzaju i zadania rodzaju, którego nie ma żaden zbiornik, żeby agenci dostawali jak najwięcej pracy. Jeśli nie zrobisz własnego zbiornika `any`, są w nim wszyscy agenci ze zbiorników w tle tego przebiegu, wybierani inteligentnie, a zadanie rusza bez pytania. Gdy agent jest zajęty w tym folderze, zadanie bierze następny wolny.
- Zadanie dostaje jeden agent ze zbiornika. W domyślnym trybie **inteligentnie** pierwszy jest wolny agent, któremu zostało najwięcej limitu, z poprawką na to, jak radził sobie w tym zbiorniku przez ostatnie 30 dni. Możesz też wybrać sam limit albo własną kolejność.
- Gdy agent zawiedzie lub skończy mu się limit, zadanie przejmuje następny ze zbiornika, a raport o tym mówi.
  - Gdy zadanie z komendą sprawdzającą zatrzyma limit, kolejny przebieg, tego samego lub innego agenta, pracuje dalej w tym samym worktree. Agent dowiaduje się z polecenia, że praca jest nieskończona, pochodzi z wcześniejszego przebiegu i trzeba ją najpierw przejrzeć. Na końcu i tak rusza całe sprawdzenie, a dopóki nie przejdzie, praca nie jest pokazywana jako gotowa zmiana.
  - Gdy tego worktree już nie ma albo nie da się go użyć, zadanie zaczyna się od nowa od ostatniego commita. Jeśli stary folder nadal istnieje, raport podaje, gdzie jest.
  - Agent z własną komendą w `commands` sam robi swój worktree, więc nie kontynuuje takiej pracy i nikt nie kontynuuje jego pracy.
- Gdy wszystkim odpowiednim agentom w tle skończy się limit, także nowe zadanie może czekać na najbliższe znane odnowienie w ciągu 24 godzin od początku pierwszego oczekiwania. Wstrzymani agenci są pomijani. Bez znanego odnowienia w tym czasie Whipster odrzuca nowe zadania i kończy te w kolejce. Whipster kończy zadanie, które czeka dłużej niż 24 godziny, nawet jeśli limit odnowił się, gdy agent był zajęty. Oczekiwanie przetrwa restart i można je anulować. Zmiana odesłana do poprawki dostaje nowe 24 godziny.
  - Gdy agent zgłosi, że skończył mu się limit, Whipster najpierw ponownie odczytuje limity, najdłużej przez 40 sekund, i dopiero wtedy decyduje, co dalej z zadaniem.
  - Przed odnowieniem agent objęty limitem może zacząć zadanie tylko wtedy, gdy odczyt zrobiony po rozpoczęciu oczekiwania potwierdzi, że wystarczy mu limitu. Starszy wpis ręczny nie wystarczy. Po restarcie Whipster sprawdza limity przed wznowieniem kolejki.
  - Czekające zadania nie liczą się do otwartych zadań sesji. Whipster wstrzymuje przyjmowanie nowych zadań z sesji, gdy czeka co najmniej 16 jej zadań w trybie Normalnym lub 80 w Turbo. Wcześniej przyjęte zadania mogą dołączyć do kolejki także po przekroczeniu tego progu.
- **Rezerwy i limity przed odnowieniem**, ustawiane w zakładce **Zużycie i wyniki**:
  - Rezerwa ogólna (`routing.reserve`, domyślnie 10%): agent, któremu zostało najwyżej tyle limitu, jest pomijany.
  - Rezerwa tygodniowa (`routing.weekReserve`, np. `{ "claude": 20 }`, domyślnie nieustawiona): agent, któremu zostało najwyżej tyle limitu tygodniowego, a w Groku także miesięcznego, jest ostatni. Zadanie w kolejce czeka wtedy na zajętego agenta powyżej jego rezerwy. Zadanie dla wskazanego agenta i zmiana odesłana do poprawki pomijają tę rezerwę. Gdy jest ustawiona, limit tygodniowy blokuje agenta dopiero przy 0%; dla limitu 5-godzinnego nadal liczy się rezerwa ogólna.
  - Limit przed odnowieniem (`routing.expiringHours`, domyślnie 0 = wyłączone): w zbiorniku **inteligentnie** agent przechodzi na początek, gdy jego limit tygodniowy, a w Groku także miesięczny, odnowi się w ciągu tylu godzin i zostało co najmniej 30%. Jego dotychczasowe wyniki nadal się liczą, więc agent ze słabymi wynikami może nie być pierwszy. W Turbo wyprzedza najmniej zajętego agenta tylko wtedy, gdy prowadzi w kolejności. Agent, który ma najwyżej tyle, ile jego rezerwa tygodniowa, zostaje ostatni. Te same godziny decydują, kiedy ruszają [zadania odłożone na później](#zadania-odłożone-na-później).
- **Normalny i Turbo**: przełącznik **Turbo** obok liczników w zakładce **Pulpit** ustala, ile pracy idzie naraz. Działa, dopóki go nie wyłączysz.
  - Normalny: do 4 zadań w tle naraz, po jednym na agenta w folderze. Sesja może mieć 8 otwartych zadań.
  - Turbo: do 12 naraz i 40 otwartych zadań w sesji. Jeden agent może wziąć kilka zadań w tym samym projekcie, każde we własnym worktree. W zbiorniku **smart** pierwszy jest najmniej zajęty agent. Zadania z `output` nadal idą po jednym na agenta w folderze, bo pracują w prawdziwym folderze.
  - Liczba zadań działających naraz obejmuje wszystkie sesje. Kolejne zadania czekają i ruszają, gdy któreś się skończy. W obu trybach naraz działają najwyżej 2 sprawdzenia. Wyłączenie Turbo niczego nie przerywa: trwające zadania się kończą, a nowe mają limity trybu normalnego.
- **W tle**: Whipster sam uruchamia agenta. Bez komendy sprawdzającej agent może tylko czytać. Z komendą pracuje w osobnym worktree Gita, Whipster uruchamia sprawdzenie, a po błędzie daje agentowi jeszcze jedną próbę. Claude Code i Grok mogą też same uruchamiać komendy sprawdzenia w trakcie pracy, oprócz tych po `cd` i tych ze znakami specjalnymi, takimi jak nawiasy, przecinki czy `*`. Niczego nie commituje za Ciebie.
- **Wspólne foldery**: worktree powstaje z ostatniego commita, więc nie ma w nim ignorowanych folderów, takich jak `var`, `.venv` czy `node_modules`. Przez `share` prowadzący podpina je do worktree: jako junction w Windows, a gdzie indziej jako dowiązanie symboliczne. Nie są kopiowane: agent czyta prawdziwe dane, a to, co w nich zapisze, zmienia je, więc nie udostępniaj folderu, który przebudowuje komenda sprawdzająca. Udostępnić można tylko foldery ignorowane przez Gita i nie agentowi, który ma własną komendę w `commands`. Nigdy nie trafiają do zmiany, a Whipster usuwa tylko dowiązania, nigdy danych. Przy `share` Whipster pomija agentów z własną komendą i odrzuca zadanie przed pytaniem o zgodę, jeśli nikt nie zostanie.
- **Przygotowanie**: przez `prepare`, tylko razem z `check`, prowadzący podaje jedną komendę, która przygotowuje świeży worktree, zanim ruszy agent, np. `npm ci`. Agent może wtedy sam uruchamiać testy, a jego polecenie podaje tę komendę.
  - Komendę obowiązują zasady dla [komend sprawdzających](#komendy-sprawdzające): ta sama długość, składnia i zgoda. Działa w tym samym folderze i środowisku co sprawdzenie, zajmuje jedno z 2 miejsc na sprawdzenia i ma własne 20 minut, które nie zmniejszają czasu agenta. Widzisz ją przy zatwierdzaniu i przy zadaniu.
  - Rusza raz na worktree: nie ponownie przy drugiej próbie, po odesłaniu zmiany ani u agenta, który kontynuuje po limicie, ale znowu, gdy worktree powstaje od nowa. Dzieje się tak też wtedy, gdy agent zatrzymał się przed jakąkolwiek zmianą, bo taki worktree Whipster usuwa.
  - Gdy się nie uda, przekroczy czas albo zostawi program, który może jeszcze działać, żaden agent nie rusza i żaden limit się nie zużywa. Zadanie kończy się jako **nie dało się zacząć**, a raport ma koniec wyjścia. Tak samo jest, gdy komenda zmieni śledzone pliki albo doda takie, których Git nie ignoruje, także tylko w indeksie Gita, bo weszłyby do zmiany; raport je wymienia. Whipster usuwa wtedy worktree, a gdy jakiś program może w nim jeszcze działać, robi to przy późniejszym starcie.
  - Foldery z `share` Whipster podpina dopiero, gdy komenda się uda, więc nie ma ich wtedy w worktree i nie może ona zmienić przez nie prawdziwych danych. Gdy utworzy coś pod tą samą ścieżką, Whipster niczego nie zastępuje: zadanie kończy się jako **nie dało się zacząć**, a raport podaje tę ścieżkę. Agent z własną komendą w `commands` nie może wziąć takiego zadania, tak jak przy `share`.
- **Wyniki do folderu**: z `output` zamiast komendy sprawdzającej agent pracuje w prawdziwym folderze projektu, może uruchamiać komendy i skrypty oraz korzystać z sieci, a wyniki zapisuje w tym folderze, który Git musi ignorować, np. `var/research`. Zgadzasz się na to raz na folder. Narzędzia CLI nie umieją ograniczyć zapisów komend powłoki, więc Whipster porównuje pliki projektu przed i po, a raport wymienia każdy zmieniony plik, przez agenta albo kogoś innego.
- **Decyzje**: gotowa zmiana, która przeszła sprawdzenie, czeka na decyzję: przyjęcie, odesłanie z uwagami (najwyżej dwa razy) albo odrzucenie. Domyślnie decyduje agent, który przekazał zadanie, zwykle prowadzący. Dla każdego zbiornika możesz wybrać innego agenta albo siebie. Przyjęta zmiana trafia do folderu projektu bez commita i tylko wtedy, gdy pasuje. Odrzucona zostaje jako plik patch. Jeśli zadanie ze sprawdzeniem skończy się inaczej, jego zmiana też czeka, razem z ostatnim raportem, i można ją odesłać albo odrzucić, dopóki istnieje jej worktree. Dotyczy to sprawdzenia, które się nie udało, trwało za długo albo nie ruszyło, agenta, który skończył z błędem, przez limit albo bez raportu końcowego, zatrzymanego zadania, końca sesji prowadzącego i restartu Whipstera, po którym zadanie [nie toczy się dalej](#gdy-whipster-uruchamia-się-ponownie). Zmiana zatrzymanego agenta czeka od chwili, gdy ten agent się zakończy. Gdy zadaniu w tle skończył się czas i odeślesz jego zmianę, praca toczy się dalej w tym worktree, chyba że agent ma własną komendę. Zadanie zatrzymane przed jakąkolwiek zmianą po prostu się zamyka. Jeśli zatrzymasz zadanie, gdy o jego zmianie decyduje inny agent, udane sprawdzenie nadal się liczy i zmianę można przyjąć. Po odesłaniu zmiany do poprawy jej wcześniejsze udane sprawdzenie już się nie liczy. Przyjęcie wymaga udanego sprawdzenia, z [jednym wyjątkiem](#gdy-sprawdzenie-nie-przejdzie). Gdy zastosowanie zmiany lub odesłanie jej do poprawy się nie uda, nadawca dostaje błąd i może ponowić decyzję.
- **Repozytorium Git w środku zmiany**: gdy agent uruchomi `git clone` albo `git init` w folderze worktree lub przestawi submoduł na inny commit, Git zapisuje tylko odnośnik do tego folderu, bez jego plików. Whipster odmawia wtedy przyjęcia zmiany, podaje nazwę folderu i zostawia decyzję otwartą; nie ocenia jej też żaden agent. Odeślij zmianę, np. z prośbą o usunięcie `.git` w środku, albo ją odrzuć. Po odrzuceniu patch zawiera resztę zmiany, a worktree z tym folderem zostaje. Submoduł, który się nie zmienił, nie przeszkadza. Repozytorium z commitami w folderze ignorowanym przez Gita, np. `dist/prototype`, nigdy nie było częścią zmiany: zmianę można przyjąć, ale worktree zostaje, a komunikat podaje ten folder. Whipster nie szuka go w zainstalowanych pakietach i pamięciach podręcznych, np. w `node_modules` czy `.venv`, ani za dowiązaniami. Whipster nie zauważy `git init` w folderze, którego pliki projekt już śledzi: pliki wejdą jak zwykle, ale historia tego wewnętrznego repozytorium zniknie razem z worktree.
- **Czytanie zmiany**: agent, który decyduje o zmianie ze swojego zadania, czyta ją przez `read_change` z numerem zadania. Może to zrobić tylko sesja, która może wywołać `decide_change`, i tylko dopóki zmiana czeka na decyzję.
  - Pierwsza strona zaczyna się od listy zmienionych plików z liczbą dodanych i usuniętych linii, a dalej jest patch. Obejmuje commity agenta oraz pliki nowe, usunięte, przeniesione i binarne, te ostatnie bez treści.
  - Strona ma najwyżej 20000 znaków i podaje `offset` następnej. Gdy ktoś zmieni pliki między dwiema stronami, Whipster każe czytać od początku.
  - Pliki lock i wygenerowane, np. `package-lock.json` albo `dist/app.js`, są na liście, ale ich treść widać dopiero po podaniu nazwy w `file`. `file` przyjmuje tylko nazwy z listy.
  - Sekrety są ukryte tak jak w raportach, a lista mówi, w których plikach.
  - Każda strona podaje pieczęć. Z `seal` w `decide_change` Whipster nie przyjmie zmiany, gdy pliki albo commit, z którym są porównywane, są inne niż przy czytaniu, np. dlatego, że testy zapisały plik w worktree. Bez pieczęci zmiana jest przyjmowana w takim stanie, w jakim jest w tej chwili.
- **Wybrany commit**: z `commit`, czyli pełnym lub skróconym SHA (szesnastkowo), zadanie bez `check` i `output` czyta dokładnie ten commit, a nie bieżący folder, więc w trakcie przeglądu nic się nie zmienia. Agent pracuje w tymczasowym worktree, a polecenie i raport podają pełny SHA. Nie ma tam folderów ignorowanych przez Gita, takich jak `node_modules`. Brakuje też submodułów, a pliki Git LFS zostają wskaźnikami; polecenie i raport je wymieniają. Whipster niczego tu nie pobiera, więc commit, którego obiektów brakuje w częściowym klonie, zostaje odrzucony. Whipster usuwa worktree na końcu, a jeśli w międzyczasie został zamknięty, przy następnym starcie, i tylko taki, który sam oznaczył jako własny. Dopóki uruchomiony tam program może jeszcze działać, worktree zostaje do późniejszego startu. Pliki, które agent tam zmienił, przepadają, a raport o tym mówi. Nieznany SHA zostaje odrzucony, zanim ruszy jakikolwiek agent, podobnie jak zbiornik, który przekazuje zadania otwartym sesjom.
- **Modele**: w zbiorniku w tle ustawiasz model i wysiłek dla każdego agenta oraz dla zadań lekkich, standardowych i trudnych. Prowadzący podaje trudność w `send_task`; trudne wymaga uzasadnienia, które widzisz przy zatwierdzaniu. Bez trudności agent dostaje ustawienie standardowe albo swoje domyślne. Wysiłek dla trudności bez Twojego ustawienia: low, medium, high.
- **W otwartej sesji**: zadanie trafia do sesji otwartej w tym samym folderze i rusza, gdy agent skończy turę.
- Dla każdego zbiornika wybierasz, czy Whipster ma pytać o zgodę przed przekazaniem. Gdy o zmianach decydujesz Ty, zatwierdzasz też każdą komendę sprawdzającą i komendę `prepare`, raz na folder; zapamiętane są w **Ustawieniach**. Gdy decyduje agent, a zbiornik nie pyta, każdy program i skrypt w projekcie rusza jako sprawdzenie bez pytania; [Komendy sprawdzające](#komendy-sprawdzające) wymieniają wyjątki. Komenda sprawdzająca uruchamia kod projektu z Twoimi uprawnieniami. Żeby wszystkie komendy i zadania z `output` ruszały bez pytania, wyłącz w Ustawieniach **Pytaj o nowe komendy sprawdzające i zadania z wynikami do folderu** (`"askCommands": false`); zbiornik, który ma pytać, dalej pyta. Gdy zadanie nie zostanie wysłane, nadawca dowie się dlaczego: odmówiłeś, czas minął bez odpowiedzi, nie ma kogo zapytać, bo Whipster działa bez okna, prośba została wycofana albo Whipster został zamknięty. Gdy praca w tle wymagała zgody, raport mówi, że nie było kogo zapytać.
- **Przerwanie wywołania**: gdy zatrzymasz agenta, który czeka w narzędziu routera, np. klawiszem Esc, a jego narzędzie zgłosi to serwerom MCP albo zamknie połączenie, Whipster od razu kończy czekanie. Nieprzekazany raport przychodzi na koniec którejś z następnych tur, zadanie dla tej sesji zostaje w kolejce, a zadanie, które czeka jeszcze na Twoją zgodę, jest wycofywane. Zadanie już wysłane trwa dalej, a jego raport przychodzi jak zwykle.
- Jeden agent zleca pracę. Pozostali mogą przekazać dalej część otrzymanego zadania tylko wtedy, gdy zbiornik na to pozwala, najwyżej trzy kroki w głąb.
- Agent pracujący w folderze z wieloma projektami może skierować zadanie do jednego z nich albo do worktree Gita repozytorium z tego folderu, gdziekolwiek ten worktree leży. Sesja, która przeszła przez `cd` do worktree repozytorium z innego miejsca, nadal może wskazać folder, w którym ją otwarto, i foldery w nim, o ile sam worktree leży w dozwolonym folderze. Whipster zapamiętuje folder otwarcia raz na sesję, z jej pierwszego hooka i pierwszego żądania, więc sesja, którą zobaczył dopiero po przejściu, nie może tego zrobić.
- **Podagenci**: gdy prowadzący chce uruchomić własnego podagenta, a któryś zbiornik może teraz wziąć pracę, Whipster go zatrzymuje i każe użyć `send_task`. Podagent rusza normalnie, gdy router jest wyłączony lub nie działa w tej sesji, nikt nie jest wolny albo od Twojego ostatniego polecenia jakieś zadanie się nie udało lub zostało odrzucone. Rodzaje wpisane w **Ustawieniach**, np. `browser`, ruszają zawsze. `Workflow` w Claude Code jest zatrzymywany tak samo. Gdy żaden zbiornik nie podoła pracy, np. bo wymaga danych, narzędzi albo dostępu, które ma tylko prowadzący, prowadzący uruchamia podagenta ponownie z linią `whipster:local: <powód>` w poleceniu. Podagent rusza, a **Wyniki** pokazują go z powodem w części **Podagenci poza routerem**.
- W zakładce Pulpit zatrzymasz zadanie w tle, przeczytasz raport i zdecydujesz o zmianie. **Wyniki** w zakładce **Zużycie i wyniki** pokazują ukończone zadania, przyjęte zmiany, typowy czas i tokeny dla agentów i zbiorników oraz to, jak często Whipster Cię pytał.
- Po restarcie Whipstera w systemach Linux i Windows działająca sesja łączy się ponownie przy następnym wywołaniu narzędzia, jeśli nie zginęło żadne zdarzenie z hooka, a proces agenta ma nadal ten sam numer i czas startu. Whipster sprawdza czas startu ponownie przy każdym wywołaniu narzędzia i usuwa sesję, gdy jej numer procesu przejął inny proces. Na macOS albo gdy sesja nie została połączona lub została usunięta, wyślij w niej jeszcze jedną wiadomość. Wyjątki:
  - Kilka sesji jednego procesu łączy się ponownie razem, a wiadomość w jednej z nich ani jej koniec nie usuwa pozostałych. Gdy z tego procesu zgłosi się sesja, która nie była ponownie połączona, albo Whipster nie może ustalić jej procesu, usuwane są ponownie połączone sesje tego samego narzędzia, które od restartu nic nie wysłały: te z tego procesu, a gdy proces jest nieznany, wszystkie.
  - Gdy ponownie połączoną sesję kontynuuje inny proces, sesja przyjmuje folder, który zgłasza ten proces, a nie ten, w którym otwarto ją wcześniej.
  - Gdy sesja skończy się lub przejdzie do innego procesu, kiedy Whipster dopasowuje do niej wywołanie narzędzia, to wywołanie jest odrzucane.
- Zadania i raporty są w `~/.whipster/tasks.json`, więc przetrwają restart. Gdy ten plik jest uszkodzony, Whipster zachowuje go jako `tasks.json.damaged-1` (albo z kolejnym wolnym numerem), zaczyna nową listę z dalszą numeracją zadań, jeśli da się ją odczytać, i mówi o tym w panelu. Gdy pliku nie da się odczytać, np. dlatego, że blokuje go inny program, Whipster ponawia próby przez około sekundę. Jeśli to nie pomoże, zostawia plik nietknięty, nie zapisuje zadań do ponownego uruchomienia i mówi o tym w panelu. Panel pokazuje też, że zadań nie da się zapisać. Gdy sesja prowadzącego się skończy, jego zadania działają jeszcze 10 minut, a potem te nadal otwarte są zamykane; ich zmiany czekają na decyzję. Nowa sesja prowadzącego z tego samego narzędzia i w tym samym folderze przejmuje zadanie, gdy wywoła `wait_for_result`, `read_change` albo `decide_change` z jego numerem. Co dzieje się z otwartymi zadaniami, opisuje część [Gdy Whipster uruchamia się ponownie](#gdy-whipster-uruchamia-się-ponownie). Zmiany czekające na decyzję zostają aż do decyzji, nieprzeczytane raporty 7 dni, a inne zadania, dopóki są wśród ostatnich 30. Wyniki obejmują ostatnie 31 dni.
- Zakładka **Pulpit** zaczyna się od części **Czeka na Ciebie**: są w niej zgody i zmiany, o których decydujesz Ty. Ich liczba jest na zakładce i na dolnym pasku. Zmiana trafia tam też wtedy, gdy nikt inny nie może zdecydować, bo router jest wyłączony albo jej zbiornika już nie ma. **Pracuje** pokazuje sesje, a pod każdą jej trwające zadania, potem zadania w kolejce. **Nierozstrzygnięte zmiany agentów** to zamknięta lista gotowych zmian, o których prowadzący lub inny agent jeszcze nie zdecydował. Możesz je tam przyjąć, odesłać albo odrzucić, także wszystkie naraz. **Zakończone sesje**, **Nieaktywne sesje** i **Zakończone i nieaktywne zadania** to zamknięte części ze swoją liczbą; w ostatniej są też zadania przekazane sesji, która jest już nieaktywna. Każda lista pokazuje 10 pozycji, najpierw te z najnowszą aktywnością, a **Pokaż więcej** dodaje kolejne 10; zmiany do decyzji widać zawsze wszystkie.
- Zadanie jest na liście pod swoim tytułem, czyli `title` z `send_task`: jedna linia, najwyżej 80 znaków. Bez tytułu Whipster pokazuje pierwsze zdanie zadania. **Pełna treść zadania** otwiera resztę. Sesja i zadanie pokazują nazwę swojego repozytorium Git, także w worktree, a gdy go nie ma, nazwę folderu. Pełna ścieżka jest w podpowiedzi.
- Sesja staje się nieaktywna po 2 godzinach bez zdarzenia z hooka, wywołania routera i, gdy pracuje lub czeka, bez nowego wpisu w jej zapisie rozmowy. Pozostaje aktywna, gdy czeka na Twoją odpowiedź w panelu, ma trwające zadanie albo pracuje lub czeka, a Whipster widzi jej proces. Czas uśpienia komputera nie liczy się sesji, która pracuje lub ma trwające zadanie; cisza sprzed uśpienia i po nim się sumuje. Kolejne zdarzenie znów ją aktywuje. Po 12 godzinach bez znaku życia, gdy Whipster nie widzi też jej procesu, sesja jest zapominana, a jej zadania są zamykane tak jak po końcu sesji. Sesja z trwającym zadaniem ma na to 24 godziny, żeby nie przerwać długiej, cichej pracy, a zadanie martwej sesji i tak się kiedyś skończyło. W zadaniu w tle agent ma też własny limit 90 minut, a każde uruchomienie sprawdzenia osobny limit 20 minut. Sesja, której prośba czeka na Twoją odpowiedź, nie jest zapominana.

Agenci łączą się z routerem przez MCP i mają narzędzia `list_agents`, `send_task`, `wait_for_result`, `read_change`, `decide_change`, `wait_for_task` i `finish_task`. Wybierz **Podłącz router** przy narzędziu i zacznij w nim nową sesję. Gdy odpowiedź mówi, że most jest w innej wersji niż Whipster, zacznij nową sesję; wczyta ona aktualny.

`list_agents` podaje też folder, z którego sesja może wysyłać zadania, i limity: 6000 znaków na zadanie, 6000 na uwagi do odesłanej zmiany i 200 na komendę sprawdzającą albo komendę `prepare`. Dłuższy tekst zostanie odrzucony z podaniem jego prawdziwej długości, nigdy ucięty. Gdy agent wybrany do decyzji odsyła zmianę z dłuższymi uwagami, zmiana czeka na decyzję prowadzącego albo Twoją, a pełne uwagi są w raporcie. Powód w `override` może mieć 2000 znaków. Obok pozostałego limitu agenta widać, jak dawno został odczytany albo wpisany. Agentowi w tle, który nie dostał od prowadzącego dozwolonego folderu, nie proponuje worktree Gita, bo nie może on ich używać.

Kontrola podagentów korzysta z hooka `PreToolUse` w Claude Code, Codeksie i Groku. Dla OpenCode Whipster jeszcze jej nie ma. Whipster przy starcie sam aktualizuje hooki podłączonych narzędzi. W Codeksie sprawdzani są też podagenci podagentów, bo jego hook nie mówi, kto pyta.

Sprawdzone z prawdziwymi narzędziami: Claude Code przekazał zadanie Codexowi w tle, ze zgodą, osobnym worktree, sprawdzeniem i raportem. Przekazanie do otwartej sesji sprawdzono z prawdziwym Claude Code i symulowanym Codexem. Grok, OpenCode i Claude Code jako wykonawcy w tle nie były jeszcze próbowane.

## Zadania odłożone na później

Z `later: true` w `send_task` prowadzący odkłada zadanie dla zbiornika w tle, zamiast je uruchamiać. To sposób na pożyteczną pracę, która może poczekać. Whipster sprawdza je jak każde inne i od razu pyta o zgodę, jeśli jest potrzebna, a nie dopiero przy starcie. Odpowiedź podaje numer, a `wait_for_result` mówi, że zadanie jest odłożone. Gdy nie da się zapisać `tasks.json`, Whipster odmawia i nie zachowuje zadania. Odłożone zadanie zachowuje komendę sprawdzającą i komendę `prepare`, także po restarcie, a jedno pytanie przy wysłaniu obejmuje obie.

Odłożone zadanie rusza samo, gdy spełnione jest to wszystko:

- Limit tygodniowy agenta, który może je wziąć, a w Groku także miesięczny, odnowi się w ciągu godzin z ustawienia **Najpierw zużyj limit, który odnowi się w ciągu (h)** i zostało co najmniej 30%. Dotyczy to każdego zbiornika w tle, nie tylko „inteligentnie”. Odczyt starszy niż 20 minut, odczyt z przyszłości po cofnięciu zegara i wartość wpisana ręcznie się nie liczą, więc OpenCode nigdy nie zaczyna takiego zadania sam. Gdy godziny są ustawione na 0, odłożone zadania ruszają tylko ręcznie. Prowadzący może korzystać z tego samego abonamentu. Odłożone zadanie zużywa wtedy także ich wspólny limit tygodniowy. To celowe, bo rusza samo tylko wtedy, gdy ten limit i tak by przepadł.
- Ten agent jest wolny i nie robi innego odłożonego zadania, w żadnym folderze. Limit 5-godzinny, rezerwy, wstrzymani agenci i liczba zadań naraz działają jak przy każdym zadaniu.
- Folder projektu, zbiornik i rola nadal istnieją. W zbiorniku, który pyta, zadanie mogą wziąć tylko agenci wymienieni w zgodzie.
- Ustawienia nadal pozwalają na to bez pytania. Gdy zbiornik zaczął pytać, komenda sprawdzająca albo komenda `prepare` jest nowa lub nie jest już zapamiętana, folder nie jest już dozwolony albo link prowadzi go teraz w inne miejsce, zadanie czeka. Lista pokazuje wtedy całą prośbę z agentami, rolą, sprawdzeniem, komendą `prepare` i folderami, a **Zgódź się i uruchom** oznacza Twoją zgodę. Zadanie mogą wziąć tylko wymienieni tam agenci.
- Start da się zapisać w `tasks.json`, dzięki czemu po awarii żadne zadanie nie rusza drugi raz. Jeśli się nie da, Whipster próbuje później.

Whipster szuka takich zadań przy każdym odczycie limitów, co 5 minut, gdy kończy się inne zadanie i gdy zmienisz ustawienia. Zadania z kolejki mają pierwszeństwo. Jeśli właściwy moment trwa już przy odkładaniu, zadanie rusza od razu, a odpowiedź o tym mówi. Gdy agentowi się nie uda, zadanie przejmuje następny w zbiorniku, jak zawsze. Gdy komenda `prepare` się nie uda, zadanie kończy się jako **nie dało się zacząć** z raportem i nie rusza ponownie.

**Odłożone na później** w zakładce Pulpit pokazuje te zadania z folderem, wiekiem i powodem, dla którego jeszcze nie ruszyły. **Uruchom teraz** uruchamia zadanie według zwykłych zasad, także przy wyłączonym ustawieniu; może ono wtedy poczekać w kolejce. **Usuń** je kasuje. Odłożonych zadań może być 50. Starsze niż 60 dni są oznaczone, a nie kasowane.

Odłożone zadania nie liczą się do otwartych zadań sesji i zostają po jej końcu oraz po restarcie. Gdy takie zadanie już ruszy, działa dalej także po końcu tej sesji. Raport dostaje sesja, która je odłożyła, jeśli jeszcze działa, na koniec którejś ze swoich tur. Zostaje on też w zakładce Pulpit jak inne nieprzeczytane raporty. Nowa sesja prowadzącego z tego samego narzędzia i w tym samym folderze może przejąć zadanie przez `wait_for_result`.

## Komendy sprawdzające

W zbiorniku, który nie pyta i w którym decyduje agent, bez pytania ruszają na przykład:

- `npm ci && npm test`, `cd server && uv run pytest`, `bash scripts/check.sh`, `docker compose config`,
- `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`: pakiety z plików projektu,
- `uv run --with pytest pytest`, `npx vitest run`: znane narzędzia do testów po nazwie.

Whipster pyta, a [bez okna](headless.pl.md) odmawia, gdy w komendzie jest:

- `sudo`, `su`, `doas`, `pkexec` albo `runas`,
- krok o nazwie `publish`, `unpublish`, `deploy`, `release`, `push`, `upload` lub `login`, `docker build --push` albo skrypt z takim słowem w nazwie, np. `scripts/deploy.sh`; przechodzą argumenty popularnych narzędzi do testów, pliki testów, `dotnet publish` bez profilu publikacji oraz konfiguracja lub profil `Release`,
- instalacja globalna albo instalacja po nazwie pakietu, który nie jest znanym narzędziem do budowania lub testów, np. `npm install left-pad`,
- nazwa pliku z sekretami, np. `.env`,
- ścieżka bezwzględna, z katalogu domowego albo z `..`, a także adres WWW inny niż `localhost`; przechodzą przełączniki MSBuild, np. `/p:Nazwa=wartość`, i ścieżki wewnątrz kontenera w `docker run -v ./:/app -w /app`,
- składnia powłoki inna niż `&&`, podwójne cudzysłowy i wzorce z `*` lub `?`: potoki, przekierowania, podstawienia, pojedyncze cudzysłowy, nawiasy, `#`; w podwójnym cudzysłowie zatrzymywane są też `$`, odwrotny apostrof, `\`, `%`, `!` i `^`, a wszędzie wzorce plików ukrytych lub z sekretami, np. `.e*` czy `*.pem`,
- `ssh`, `scp`, `sftp`, `rsync`, `curl` albo `wget`,
- rekurencyjne `rm`, `find -delete` albo komenda Gita inna niż typowe komendy, które tylko czytają,
- kod w wierszu, np. `bash -c`, `python -c` czy `node -e`, albo program uruchamiający inny, np. `env`, `xargs` czy `eval`.

Prośba o zgodę i odmowa podają słowo, które ją wywołało, i mówią, jak zmienić komendę. Zwykle wystarczy przenieść ten krok do skryptu w projekcie. Whipster czyta tylko komendę, nie skrypty, które ona uruchamia.

## Gdy sprawdzenie nie przejdzie

Sprawdzenie, które ruszyło i się nie udało, mówi coś o zmianie. Sprawdzenie, które nie mogło ruszyć, nie mówi nic. Sprawdzenie, które trwało za długo, nie dało wyniku. Whipster rozróżnia te trzy wyniki w zadaniu, w raporcie, w zakładce Pulpit i w wynikach.

| Wynik | Kiedy | Kolejna próba agenta |
| --- | --- | --- |
| **sprawdzenie nie ruszyło** | są na to dowody z listy poniżej | nie |
| **sprawdzenie trwało za długo** | po 20 minutach nadal działało | nie |
| **nieudane sprawdzenie** | każdy inny koniec z błędem | jedna |
| **brak raportu końcowego** | agent skończył bez odpowiedzi i nie ma udanego sprawdzenia | jedna, przy wbudowanej komendzie |

20 minut liczy się od startu sprawdzenia, bez czekania na wolne miejsce, i nie zmniejsza 90 minut agenta. Gdy miną, Whipster zatrzymuje sprawdzenie razem z programami, które uruchomiło, zostawia zmianę do decyzji i podaje w raporcie, jak długo sprawdzenie działało.

Agent albo sprawdzenie może się skończyć, gdy uruchomiony przez nie program, np. serwer deweloperski, nadal trzyma ich wyjście. Whipster czeka wtedy 3 sekundy na resztę wyjścia, zatrzymuje ten program i bierze prawdziwy kod wyjścia agenta albo sprawdzenia. To nie jest przekroczenie czasu, także wtedy, gdy limit minie w trakcie tego czekania. W Linuksie i macOS Whipster zatrzymuje też program, który został, ale nie trzyma wyjścia, np. serwer deweloperski piszący do pliku. Robi to od razu po końcu agenta albo sprawdzenia, a ich wynik się nie zmienia. Program, który to zignoruje, jest zabijany po 1 sekundzie.

Whipster nie zawsze może zatrzymać wszystko. W Windows znajduje programy agenta albo sprawdzenia tylko, dopóki działa proces, który sam uruchomił, więc programu pozostawionego po jego końcu nie zatrzyma. W każdym systemie program może się też odłączyć. Gdy 2 sekundy po zatrzymaniu coś nadal trzyma wyjście, zadanie idzie dalej, a raport mówi, że jakiś program może wciąż działać i zmieniać pliki. Czytaj zmianę dopiero, gdy ten program się skończy; jeśli sam się nie kończy, zakończ go. Do tego czasu Whipster nie przyjmuje ani nie odrzuca zmiany, nie daje jej agentowi do oceny i zostawia worktree. Nie uruchamia tam też żadnego agenta: po nieudanym sprawdzeniu nie ma drugiej próby, a zmiana odesłana w tym czasie znów czeka na decyzję, co liczy się jako jedno z dwóch odesłań. Whipster nie zauważy programu, który się odłączył i nie trzyma już wyjścia. W Windows nie zauważy żadnego programu, który został i nie trzyma wyjścia.

Te same zasady działają po restarcie. Whipster zapisuje pracujących agentów i sprawdzenia w `~/.whipster/programs.json`, z numerem procesu i czasem startu. Gdy któryś działa nadal po awarii albo zabiciu Whipstera, mówi o tym raport jego zadania. Po restarcie Whipster nie kończy takiego programu, bo jego numer może już należeć do innego. W Linuksie i macOS znajduje też to, co agent albo sprawdzenie zostawiło po swoim końcu, a w Windows tylko proces, który sam uruchomił. Nie obejmuje to pierwszego uruchomienia agenta z własną komendą w `commands`: ta komenda sama tworzy worktree, a Whipster poznaje jego miejsce dopiero na końcu.

Worktree, w którym `prepare` nie skończyło się przed zamknięciem albo awarią Whipstera, nigdy nie jest używany: nie rusza w nim żaden agent i nie ma w nim zmiany do decyzji. Whipster usuwa go przy następnym starcie. Dopóki jakiś program może w nim jeszcze działać, raport podaje ten folder, a Whipster usuwa go przy późniejszym starcie.

**Pliki zmienione po sprawdzeniu**: Whipster zapamiętuje zawartość zmiany z chwili, gdy sprawdzenie się udało. Gdy pliki później się różnią, odmawia ich przyjęcia i nie daje ich agentowi do oceny. Odeślij zmianę albo ją odrzuć. Żeby przyjąć ją mimo to, prowadzący wywołuje `decide_change` z `accept` i powodem w `override`; w zakładce Pulpit wybierz najpierw **Przyjmij**, potem wpisz powód i wybierz **Przyjmij mimo to**. Nie obejmuje to agenta z własną komendą w `commands` ani zadań ze starszych wersji.

Whipster uznaje, że sprawdzenie nie ruszyło, tylko wtedy, gdy:

- nie uruchomiła się jego powłoka,
- nie udał się krok przygotowania przed sprawdzeniem, np. `npm ci` w `npm ci && npm test`, więc samo sprawdzenie się nie zaczęło,
- skończyło się kodem 126 lub 127, a w Windows także kodem 9009 albo komunikatem o nieznanym poleceniu,
- jego ostatnie linie mówią, że brakuje `JAVA_HOME` lub jest błędne,
- w Windows `bash` uruchomił Podsystem Windows dla systemu Linux, w którym nie ma dystrybucji,
- w Windows sprawdzenie doszło do kroku, który zaczyna się od `bash`, a nie ma go wcale albo jest tylko ten z Podsystemu Windows dla systemu Linux. Whipster mówi to i nie uruchamia tego kroku, także wtedy, gdy ten podsystem ma działającą dystrybucję. Wcześniejsze kroki działają, a gdy któryś się nie uda, liczy się ta porażka. `bash` za innym operatorem albo taki, który ma inne wyjście, np. w `npm test || bash report.sh` i `bash check.sh || npm test`, Whipster zostawia powłoce.

Sprawdzenie pozostaje nieudane, gdy w tym, co wypisało, widać wyniki testów; wyjątkiem jest nieudany krok przygotowania. Pozostaje nieudane także wtedy, gdy przyczyną może być sama zmiana: agent zmienił plik zależności lub budowania, np. `package.json`, albo plik wymieniony w komendzie lub w jej ostatnich liniach, albo zepsuł się własny skrypt instalacyjny projektu. Gdy dowody nie są jasne, sprawdzenie pozostaje nieudane. Brak Javy albo `bash` bez dystrybucji to porażka agenta tylko wtedy, gdy zmienił plik wymieniony w komendzie lub w jej ostatnich liniach albo plik programu z nieudanego kroku: `package.json` i podobne dla npm, pnpm, yarn i bun, pliki Gradle dla `gradlew`.

Raport dla nadawcy, zadanie i zakładka Pulpit pokazują, który krok się nie udał, jego kod wyjścia, sygnał albo przekroczenie czasu oraz koniec wyjścia, najwyżej około 3000 znaków. W nich i w treści każdego raportu agenta w tle Whipster ukrywa typowe rodzaje tokenów, klucze prywatne, hasła, także w adresach, i wartości zmiennych środowiskowych, których nazwy wyglądają na sekretne. Nie wychwyci to każdego sekretu, więc nie wypisuj sekretów w sprawdzeniu.

Błąd środowiska nigdy nie daje agentowi kolejnej rundy. Kroki Whipster rozróżnia tylko w komendzie, która łączy je przez `&&` i nie ma innych operatorów. Wynik, który nie jest winą agenta, nie obniża jego miejsca w zbiorniku **inteligentnie**.

**Przyjęcie mimo to**: po sprawdzeniu, które się nie udało, trwało za długo albo nie ruszyło, prowadzący może wywołać `decide_change` z `verdict` `accept` i powodem w `override`. W zakładce Pulpit wpisz powód i wybierz **Przyjmij mimo to**. Whipster zapisuje, kto przyjął zmianę (w wynikach pole `acceptedBy`) i dlaczego: w raporcie, w zadaniu i w wynikach w `tasks.json`. Bez powodu zmiana nie zostanie przyjęta. Po każdym innym końcu bez udanego sprawdzenia, np. po braku raportu końcowego, błędzie, zatrzymaniu albo restarcie, nie pomoże nawet powód. Gdy w zbiorniku o zmianach decydujesz Ty, prowadzący nie może tego zrobić. Agent uruchomiony przez Whipstera nie może nigdy, ani dla swojej zmiany, ani dla swoich części, a agent wybrany do decyzji widzi tylko zmiany, które przeszły sprawdzenie.

Niektóre przyczyny Whipster usuwa sam:

- Gdy w Windows pierwszy `bash` na ścieżce należy do Podsystemu Windows dla systemu Linux albo nie ma żadnego, agenci i sprawdzenia dostają `bash` z Git for Windows, o ile jest zainstalowany.
- `uv venv` w komendzie sprawdzającej działa z `--allow-existing`, więc używa środowiska z poprzedniej próby. Żeby zacząć od pustego, napisz `uv venv --clear`, np. `uv venv --clear && uv pip install -e . && uv run pytest`.
- Sprawdzenia dostają środowisko Whipstera. Po ustawieniu `JAVA_HOME` uruchom Whipstera ponownie.

Przy [własnej komendzie](runners.pl.md) to Twój program uruchamia sprawdzenie i podaje wynik, więc powyższe reguły nie działają, a sprawdzenie dzieli 90 minut z agentem.

## Gdy Whipster uruchamia się ponownie

Zadania w tle przetrwają aktualizację i planowany restart. Gdy wybierzesz **Quit** w zasobniku albo usługa bez okna dostanie `SIGTERM`, Whipster zatrzymuje swoich agentów, czeka do 15 sekund, aż skończą, i zapisuje, którzy skończyli. Po następnym starcie, gdy limity są już odczytane:

- Przerwane zadanie wraca do kolejki pod tym samym numerem, z tą samą rolą, trudnością, komendą sprawdzającą, komendą `prepare` i wspólnymi folderami, przed zadaniami wysłanymi później. Pierwszeństwo ma agent, który je zaczął, a w zbiorniku, który pyta, mogą je wziąć tylko agenci wymienieni w zgodzie.
- Zadanie z komendą sprawdzającą toczy się dalej w tym samym worktree, a zadanie z `output` w tym samym folderze. Agent dowiaduje się, że praca jest nieskończona i trzeba ją najpierw przejrzeć. Gdy `prepare` się nie skończyło, zadanie dostaje nowy worktree i przygotowuje go od nowa. Zadanie, które tylko czyta, zaczyna się od nowa, podobnie jak zadanie agenta z własną komendą; raport podaje wtedy worktree, który po nim został.
- Zadania w kolejce zachowują swoje miejsce i obowiązuje je ta sama zasada dotycząca zgody. Przerwany przebieg jest w wynikach raz, jako **zamknięty Whipster**, i nie zużywa rundy poprawek.
- Prowadzący wywołuje `wait_for_result` z tym samym numerem. Jeśli czeka, gdy Whipster się zamyka, dostaje taką wskazówkę.

Zadanie kończy się jako nieukończone, gdy:

- Whipster uległ awarii, został zabity albo agent nie skończył na czas. W systemie Windows wystarczy, że nic nie potwierdza końca wszystkich jego procesów. Stary agent może jeszcze pracować, więc nic nie rusza w jego worktree. Po awarii lub zabiciu kończą się też zadania w kolejce, oprócz tych, które czekają na odnowienie limitu. Zamknięcie systemu Windows i instalator, który zamyka Whipstera siłą, działają jak zabicie, więc najpierw sam zamknij Whipstera.
- raz już wróciło do kolejki i znowu zostało przerwane.
- jest częścią przekazaną przez inne zadanie albo trafiło do otwartej sesji.
- nie ma już jego worktree lub folderu projektu albo zmieniła się jego rola. Raport mówi, co się stało.

W trzech pierwszych przypadkach zmianę z komendą sprawdzającą nadal można odesłać albo odrzucić, dopóki istnieje jej worktree.

## Przekazywanie pracy dalej

Agentowi w tle można pozwolić przekazywać części zadania innym agentom w tle. Domyślnie jest to wyłączone. Potrzebne są dwie rzeczy: pula na to pozwala (`"delegate": true`), a lead prosi o to przez `delegate: true` w `send_task`. Jeśli pojawia się prośba o zgodę, mówi o tym.

- Taki agent wysyła części tylko do pul w tle z tego samego układu, w folderze swojego zadania. Działa to też wtedy, gdy ten folder jest worktree Gita poza dozwolonymi folderami, o ile własny folder leada jest dozwolony; inne projekty leada pozostają dla niego zamknięte, podobnie jak inne worktree tego repozytorium, chyba że leżą w dozwolonym folderze leada. Jego części nie mogą przekazywać pracy dalej.
- Dostajesz pytanie tak jak przy leadzie: gdy pula pyta albo komenda sprawdzająca jest nowa, a w puli decydujesz Ty albo komenda należy do [wyjątków](#komendy-sprawdzające).
- Jedno zadanie może uruchomić łącznie najwyżej 16 części, a naraz otwartych może być najwyżej 8. Limity trybów Normal i Turbo nadal obowiązują. W trybie Normal agent, który przekazuje pracę, jest zajęty, więc część trafia do kogoś innego.
- Część bez `check` i `output` czyta folder, w którym pracuje agent, razem z jego niezacommitowanymi zmianami. Część z `check` albo `output` startuje od samego projektu (z `check` od ostatniego commita), więc ich nie widzi, a przyjęta zmiana trafia do folderu projektu.
- Część nigdy nie czeka w kolejce. Gdy nikt nie jest wolny, dostaje odmowę i agent robi to sam albo próbuje później. Tak samo, gdy część przechodzi do innego agenta albo wraca do poprawki.
- Gdy zadanie kończy się w dowolny sposób, jego niedokończone części są zatrzymywane. Ich zmiany zostają i czekają na decyzję.
- Agent nigdy nie przyjmuje ani nie odrzuca zmiany swojej części. Dopóki działa, może ją tylko odesłać z uwagami, w ramach tych samych dwóch rund, albo zostawić. Decyduje lead zadania, agent wybrany do decyzji w puli tej części albo Ty w zakładce Pulpit.
- Raport całego zadania kończy się jedną linią na każdą część i mówi, których raportów agent nie przeczytał. Zakładka Pulpit pokazuje części pod zadaniem; zatrzymanie zadania zatrzymuje też je.
- Włączasz to dla puli w tle przełącznikiem **Agenci mogą przekazywać pracę dalej**. Z wbudowanych komend potrafi to tylko Claude Code; inni agenci potrzebują [własnej komendy](runners.pl.md#przekazywanie-pracy-dalej).

## Jeden plik ustawień

Wszystko, co ustawiasz w apce, jest w `~/.whipster/config.json`. Otworzysz go z zakładki **Ustawienia**. Zapisane zmiany działają od razu, a edytory znające JSON Schema podpowiadają nazwy.

```json
{
  "$schema": "./config.schema.json",
  "settings": { "maxWhips": 3, "sound": false },
  "routing": {
    "active": "My project",
    "flows": [
      {
        "name": "My project",
        "main": "claude-desktop",
        "pools": [
          { "name": "tests", "providers": ["codex", "grok"], "pick": "limit", "background": true },
          { "name": "review", "providers": ["codex"], "background": true, "ask": false }
        ]
      }
    ]
  }
}
```

Gdy w pliku jest błąd, działają poprzednie ustawienia, a apka pokazuje, co jest nie tak. W [`commands`](runners.pl.md) możesz zastąpić wbudowany sposób uruchamiania agenta w tle własną komendą. Wtedy to ona robi worktree i sprawdzenie. Jeśli wypisze jeden obiekt JSON, Whipster odczyta z niego `worktree`, `tokens`, `stopReason`, `limit`, `tests` i `removed`. Komenda `run` dla zadań z `output` jest opcjonalna; bez niej działa wbudowana.

## Role i oceny zadań

W `~/.whipster/config.json` ustaw `settings.rolesDir` na ścieżkę do katalogu, np. `C:/example/roles`. Instrukcje zapisz w pliku `example-role.md`. Nazwa może zawierać od 1 do 40 małych liter ASCII, cyfr lub łączników. `list_agents` wyświetla dostępne nazwy. Gdy w `send_task` podasz `"role": "example-role"`, Whipster odczyta plik na komputerze i wstawi jego treść przed zadaniem. Agent otrzyma tekst także w piaskownicy. Rola może mieć najwyżej 20000 znaków, niezależnie od limitu zadania; dłuższa zostanie odrzucona z podaniem jej długości. Prośba o zgodę pokazuje początek roli, a **Pełna treść roli** otwiera całość. Jeśli Whipster uruchomi się ponownie, gdy zadanie jest otwarte, a jego rola się zmieniła lub zniknęła, zadanie zostanie zakończone, zamiast ruszyć z innymi instrukcjami.

Decyzja o zmianie sama ocenia zadanie, niezależnie od tego, kto ją podjął: przyjęcie daje `accepted`, odesłanie `rework`, a odrzucenie `rejected`. Decyzja, która się nie powiodła, niczego nie zapisuje. Zadanie raz odesłane zachowuje ocenę `rework` także po późniejszym przyjęciu, a `rejected` zawsze ma pierwszeństwo. Dotyczy to też oceny `rework` lub `rejected`, którą prowadzący podał przed decyzją: decyzja zostawia wynik albo go zaostrza, nigdy nie łagodzi. Ocena `abandoned` podana przed decyzją ustępuje wynikowi decyzji. Przyczyna i notatka zostają tylko wtedy, gdy wynik się nie zmienia. Nowy wynik z decyzji nie ma pola `cause`, dopóki prowadzący nie poda przyczyny.

Prowadzący może wywołać `rate_task` z argumentami `{"id":"1","outcome":"accepted","cause":"none"}` i opcjonalną notatką `note`, żeby dodać przyczynę i notatkę albo ocenić zadanie bez zmiany, np. przegląd. Najnowsza ocena zastępuje poprzednią w `tasks.json`. Nie zamieni jednak `rework` ani `rejected` z decyzji na `accepted`: Whipster zostawia wtedy wynik, zapisuje przyczynę i notatkę i mówi o tym w odpowiedzi. `abandoned` można podać zawsze. Raport prosi prowadzącego o ocenę tylko wtedy, gdy jej brakuje i żadna zmiana nie czeka na decyzję. Do przyjęcia zmiany służy osobne wywołanie `decide_change`.

## Kiedy bicz przestaje

Bicz przestaje po trzech użyciach na polecenie, przy pytaniu, w trybie planowania i podczas pracy w tle. Po jednym przypomnieniu milczy, aż agent poprosi o zgodę, uruchomi podagenta, zaktualizuje plan, wyślesz nowe polecenie albo minie minuta. Inne użycia narzędzi się nie liczą, bo hooki ich nie zgłaszają. Pytanie liczy się, gdy końcówka odpowiedzi o coś pyta, nawet gdy dalej jest lista opcji albo zamykający cytat, a znak zapytania w kodzie albo w adresie URL nie. Bicz, który uruchomisz sam, zawsze dochodzi.
