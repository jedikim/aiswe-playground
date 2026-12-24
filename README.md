# aiswe-playground

A small to-do app where teams of [aiSWE.org](https://github.com/jedikim/aiswe) practise: they take a story, change this code, open a pull request, wait for the checks and merge. Nothing here is a product, and `main` may change at any time.

```bash
npm start        # http://localhost:3000, or the port in PORT
npm test
```

It needs Node.js 22.13 or newer and nothing else. The list is kept in `data/items.db`, or in the file named by `DATA_FILE`. An old `data/items.json` is taken over the first time the app starts, and stays as it is.

With `PASSWORD` set, the list can only be seen and changed after entering that password, and five wrong ones in a row mean waiting a minute. Without it, or when it is empty, anybody can use the list.

After one visit with a network the page also opens without one, but only on `https://` or `localhost`: a service worker keeps the files of the page on the device, and browsers allow one nowhere else. On a plain `http://` address, such as one in the office network, the page works only with a network. While the server cannot be reached the page shows the list as last seen, from a copy that the browser keeps on the device, also without the password. It says that it is offline, switches off what needs the server, and asks for the list again by itself. Items can still be added, completed, reopened and deleted. The browser keeps these changes on the device, also when the page is closed, and the page marks the items and counts the changes. When the page is open and the server can be reached again, they are sent in the order in which they were made. When the server refuses one, the others are still sent, and the page says which one was not made and why until that is dismissed. When the server asks for the password, the changes stay on the device and are sent after it is entered. Several tabs of one browser share these changes: each shows what the others change, and only one tab at a time sends. Browsers have locks for that only on `https://` and `localhost`. On a plain `http://` address the tabs take turns with a note on the device instead, and when a tab is closed while it sends, another one goes on about ten seconds later.

`POST /api/items` with `{ "title": "Milk" }` adds an item. It can take an `id` too, such as `{ "id": "milk-1", "title": "Milk" }`: up to 200 characters of `A-Z`, `a-z`, `0-9`, `_` and `-`. Without one the server makes it. The same `id` adds nothing a second time, also when its item is in the trash, and the answer is the list as always. So a request whose answer got lost can be sent again.

An item can have up to 10 tags of up to 30 characters, put on and taken off one at a time with `PATCH /api/items/<id>` and `{ "tag": "work" }` or `{ "untag": "work" }`. `GET /api/items?tag=work` gives only the items with that tag, `?tag=work&tag=home` only those with both, and `?q=` can be added to search in their titles.

An item with a due date can repeat daily, weekly or monthly: pick it next to the date, or send `{ "repeat": "weekly" }` with `PATCH /api/items/<id>`, and `{ "repeat": null }` to stop. Clearing the due date stops it too. Finishing such an item keeps it and adds the next one, due on the first date in its rhythm that is later than today. For that the request has to say what date it is where the person is: `{ "done": true, "today": "2026-12-31" }`.

A deleted item stays in the trash for 30 days and can be restored until then. After that it is gone for good.

Below the list, the page has links to download it as JSON or CSV and a field to add the items of such a file. `GET /api/export?format=json` and `GET /api/export?format=csv` give the whole list as a file, without the trash. `POST /api/import` takes such a file as its body, up to 5,000 items and 5 MB, and adds its items at the end of the list: CSV with the `content-type` `text/csv`, anything else is read as JSON. The answer is `{ "items": [...], "added": 2, "skipped": 1 }`. An item whose `id` is in the list already is skipped, one whose `id` is in the trash is added with a new one, and one without an `id` is always added. When one item is wrong, nothing is added and the answer says which one it is.

The CSV is UTF-8, and its first line has the names of the columns: `id`, `title`, `done`, `created`, `due`, `tags`, `repeat`, `repeatDay` and `repeated`. Only `title` has to be there. `tags` is a JSON list, such as `["work","home"]`.

## Stories to try

| Story | What it shows |
|---|---|
| Show how many items are left | One small change with a test |
| Give an item a due date, sort by it, and mark what is late | A story that splits into several tasks |
| Search while typing | The server and the page change together |
| Keep the list in SQLite instead of a JSON file | A change inside, with the same tests passing |
| Ask for a password before showing the list | A risky change that a person has to approve |
| "Larger text" and "Dark mode switch" at the same time | Two teams that change the same file |

## 한국어

[aiSWE.org](https://github.com/jedikim/aiswe)의 팀이 연습하는 작은 할 일 앱입니다. 팀이 Story를 받아 이 코드를 고치고, PR을 열고, 검사를 기다렸다가 합칩니다. 제품이 아니며 `main`은 언제든 바뀔 수 있습니다.

`npm start`로 켜고 `npm test`로 시험합니다. Node.js 22.13 이상만 있으면 됩니다. 옛 `data/items.json`이 있으면 처음 켤 때 그 할 일을 옮겨 오고, 파일은 그대로 둡니다. 환경 변수 `PASSWORD`를 정해 두면 그 비밀번호를 넣어야 목록을 보고 고칠 수 있고, 정하지 않으면 누구나 씁니다. 네트워크가 있을 때 한 번 열어 본 페이지는 네트워크가 없어도 열리지만, `https://`나 `localhost`에서만 그렇습니다. 페이지의 파일을 기기에 보관하는 서비스 워커를 브라우저가 그 밖의 주소에서는 허용하지 않기 때문입니다. 사무실 네트워크의 주소처럼 그냥 `http://`인 주소에서는 네트워크가 있어야만 페이지를 쓸 수 있습니다. 서버에 닿지 않는 동안에는 브라우저가 기기에 보관한 사본으로 마지막으로 본 목록을 보여 주며, 이때는 비밀번호를 묻지 않습니다. 페이지는 오프라인이라고 알리고, 서버가 있어야 하는 기능을 끄고, 목록을 스스로 다시 요청합니다. 이때도 할 일을 더하고, 끝내고, 끝낸 것을 되돌리고, 지울 수 있습니다. 브라우저는 이런 변경을 페이지를 닫아도 기기에 보관하고, 페이지는 해당하는 할 일에 표시를 하고 변경이 몇 개인지 보여 줍니다. 페이지가 열려 있고 서버에 다시 닿으면 변경을 한 순서대로 보냅니다. 서버가 그중 하나를 거절해도 나머지는 보내며, 페이지는 어떤 변경이 왜 반영되지 않았는지 사람이 알림을 닫을 때까지 보여 줍니다. 서버가 비밀번호를 물으면 변경은 기기에 그대로 두었다가 비밀번호를 넣은 뒤에 보냅니다. 같은 브라우저의 여러 탭은 이런 변경을 함께 씁니다. 한 탭에서 바꾼 것이 다른 탭에도 보이고, 보내는 일은 한 번에 한 탭만 합니다. 브라우저는 이런 용도의 잠금 기능을 `https://`와 `localhost`에서만 제공합니다. 그냥 `http://`인 주소에서는 탭들이 기기에 남기는 표시로 차례를 정하며, 보내던 탭이 닫히면 약 10초 뒤에 다른 탭이 이어서 보냅니다. `POST /api/items`에 `{ "title": "Milk" }`를 보내면 할 일이 하나 생깁니다. `{ "id": "milk-1", "title": "Milk" }`처럼 `id`를 함께 보낼 수도 있으며, `A-Z`, `a-z`, `0-9`, `_`, `-`로 200자까지 됩니다. 보내지 않으면 서버가 만듭니다. 같은 `id`를 다시 보내면 그 할 일이 휴지통에 있더라도 아무것도 더하지 않고 평소처럼 목록으로 답하므로, 답을 받지 못한 요청은 다시 보내도 됩니다. 할 일 하나에 30자까지의 태그를 10개까지 달 수 있고, `PATCH /api/items/<id>`에 `{ "tag": "work" }`나 `{ "untag": "work" }`를 보내 하나씩 달고 뗍니다. `GET /api/items?tag=work`는 그 태그가 달린 할 일만, `?tag=work&tag=home`은 둘 다 달린 할 일만 돌려주며 `?q=`와 함께 쓸 수 있습니다. 기한이 있는 할 일은 매일, 매주, 매월 되풀이할 수 있습니다. 기한 옆의 칸에서 고르거나 `PATCH /api/items/<id>`에 `{ "repeat": "daily" }`, `"weekly"`, `"monthly"` 중 하나를 보내고, `{ "repeat": null }`로 끕니다. 기한을 지워도 꺼집니다. 되풀이되는 할 일을 끝내면 끝난 것은 남고, 오늘보다 뒤인 첫 기한의 다음 할 일이 하나 생깁니다. 이때 요청에 끝낸 사람이 있는 곳의 오늘 날짜를 함께 보내야 합니다: `{ "done": true, "today": "2026-12-31" }`. 지운 할 일은 휴지통에 30일 동안 있다가 완전히 없어지고, 그동안에는 되살릴 수 있습니다. 페이지의 목록 아래에서 목록을 JSON이나 CSV로 내려받고, 그런 파일을 골라 할 일을 더할 수 있습니다. `GET /api/export?format=json`과 `GET /api/export?format=csv`는 휴지통을 뺀 목록 전체를 파일로 줍니다. `POST /api/import`는 그런 파일의 내용을 본문으로 받아 할 일을 목록 끝에 더하며, 한 번에 5,000개, 5MB까지 받습니다. `content-type`이 `text/csv`이면 CSV로, 아니면 JSON으로 읽고, `{ "items": [...], "added": 2, "skipped": 1 }`로 답합니다. `id`가 이미 목록에 있는 할 일은 건너뛰고, 휴지통에 있는 것과 `id`가 같으면 새 `id`로 더하고, `id`가 없으면 늘 더합니다. 하나라도 잘못되면 아무것도 더하지 않고 몇 번째 할 일이 왜 잘못됐는지 알려 줍니다. CSV는 UTF-8이고 첫 줄에 열 이름 `id`, `title`, `done`, `created`, `due`, `tags`, `repeat`, `repeatDay`, `repeated`가 있습니다. 꼭 있어야 하는 열은 `title`뿐이고, `tags`는 `["work","home"]` 같은 JSON 목록입니다. 해 볼 만한 Story는 위의 표에 있습니다.
