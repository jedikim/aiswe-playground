# aiswe-playground

A small to-do app where teams of [aiSWE.org](https://github.com/jedikim/aiswe) practise: they take a story, change this code, open a pull request, wait for the checks and merge. Nothing here is a product, and `main` may change at any time.

```bash
npm start        # http://localhost:3000, or the port in PORT
npm run list     # what is left to do, by due date; npm run list -- --all shows what is done too
npm test
```

It needs Node.js 22.13 or newer and nothing else. The list is kept in `data/items.db`, or in the file named by `DATA_FILE`. An old `data/items.json` is taken over the first time the app starts, and stays as it is.

With `PASSWORD` set, the list can only be seen and changed after entering that password or `ADMIN_PASSWORD`, and five wrong ones in a row mean waiting a minute. Without it, or when it is empty, anybody can use the list.

With `ADMIN_PASSWORD` set, only who entered that password can delete items and restore them from the trash. Who entered `PASSWORD` can still see, add and change them. Without it, or when it is empty, everybody who can use the list can delete and restore too. With `ADMIN_PASSWORD` but no `PASSWORD`, anybody can see, add and change items without a password, and only deleting and restoring need the one of the admin. On the page, who cannot delete has a button "Admin" at the top instead of the buttons to delete and restore, and it opens the field for that password. Five wrong passwords mean waiting a minute here too, and entering `PASSWORD` in between does not start the count again.

An item can have up to 10 tags of up to 30 characters, put on and taken off one at a time with `PATCH /api/items/<id>` and `{ "tag": "work" }` or `{ "untag": "work" }`. `GET /api/items?tag=work` gives only the items with that tag, `?tag=work&tag=home` only those with both, and `?q=` can be added to search in their titles.

An item with a due date can repeat: pick how next to the date, or send `{ "repeat": "weekly" }` with `PATCH /api/items/<id>`, and `{ "repeat": null }` to stop. It can be `daily`, `weekdays` (every day but Saturday and Sunday), `weekly`, `biweekly` (every two weeks, counted from the due date, however late it is finished), `monthly` (on the day of the month of the due date, or the last day of a month without it) or `monthend` (on the last day of every month, whatever day the first due date is). Clearing the due date stops it too. Finishing such an item keeps it and adds the next one, due on the first date in its rhythm that is later than today. For that the request has to say what date it is where the person is: `{ "done": true, "today": "2026-12-31" }`.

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

`npm start`로 켜고 `npm test`로 시험합니다. `npm run list`는 남은 할 일을 터미널에 기한순으로 보여 주고, `npm run list -- --all`은 끝낸 것도 함께 보여 줍니다. Node.js 22.13 이상만 있으면 됩니다. 옛 `data/items.json`이 있으면 처음 켤 때 그 할 일을 옮겨 오고, 파일은 그대로 둡니다. 환경 변수 `PASSWORD`를 정해 두면 그 비밀번호나 `ADMIN_PASSWORD`를 넣어야 목록을 보고 고칠 수 있고, 정하지 않으면 누구나 씁니다. `ADMIN_PASSWORD`를 정해 두면 그 비밀번호로 들어온 사람만 할 일을 지우고 휴지통에서 되살릴 수 있고, `PASSWORD`로 들어온 사람은 보고 더하고 고칠 수 있습니다. 정하지 않거나 비워 두면 목록을 쓰는 사람은 누구나 지우고 되살립니다. `PASSWORD` 없이 `ADMIN_PASSWORD`만 정하면 누구나 비밀번호 없이 보고 더하고 고치며, 지우기와 되살리기에만 관리자 비밀번호가 필요합니다. 지울 수 없는 사람에게는 페이지에 지우고 되살리는 단추 대신 맨 위에 "Admin" 단추가 보이고, 누르면 그 비밀번호를 넣는 칸이 열립니다. 비밀번호를 다섯 번 틀리면 1분 기다려야 하고, `ADMIN_PASSWORD`가 있으면 사이에 `PASSWORD`로 들어와도 틀린 횟수가 지워지지 않습니다. 할 일 하나에 30자까지의 태그를 10개까지 달 수 있고, `PATCH /api/items/<id>`에 `{ "tag": "work" }`나 `{ "untag": "work" }`를 보내 하나씩 달고 뗍니다. `GET /api/items?tag=work`는 그 태그가 달린 할 일만, `?tag=work&tag=home`은 둘 다 달린 할 일만 돌려주며 `?q=`와 함께 쓸 수 있습니다. 기한이 있는 할 일은 되풀이할 수 있습니다. 기한 옆의 칸에서 고르거나 `PATCH /api/items/<id>`에 `{ "repeat": "weekly" }`처럼 보내고, `{ "repeat": null }`로 끕니다. 값은 `daily`(매일), `weekdays`(평일마다, 토요일과 일요일은 건너뜀), `weekly`(매주), `biweekly`(격주, 늦게 끝내도 원래 기한에서 2주씩 셈), `monthly`(매월 기한과 같은 날, 그날이 없는 달은 마지막 날), `monthend`(첫 기한이 며칠이든 매월 마지막 날)입니다. 기한을 지워도 꺼집니다. 되풀이되는 할 일을 끝내면 끝난 것은 남고, 오늘보다 뒤인 첫 기한의 다음 할 일이 하나 생깁니다. 이때 요청에 끝낸 사람이 있는 곳의 오늘 날짜를 함께 보내야 합니다: `{ "done": true, "today": "2026-12-31" }`. 지운 할 일은 휴지통에 30일 동안 있다가 완전히 없어지고, 그동안에는 되살릴 수 있습니다. 페이지의 목록 아래에서 목록을 JSON이나 CSV로 내려받고, 그런 파일을 골라 할 일을 더할 수 있습니다. `GET /api/export?format=json`과 `GET /api/export?format=csv`는 휴지통을 뺀 목록 전체를 파일로 줍니다. `POST /api/import`는 그런 파일의 내용을 본문으로 받아 할 일을 목록 끝에 더하며, 한 번에 5,000개, 5MB까지 받습니다. `content-type`이 `text/csv`이면 CSV로, 아니면 JSON으로 읽고, `{ "items": [...], "added": 2, "skipped": 1 }`로 답합니다. `id`가 이미 목록에 있는 할 일은 건너뛰고, 휴지통에 있는 것과 `id`가 같으면 새 `id`로 더하고, `id`가 없으면 늘 더합니다. 하나라도 잘못되면 아무것도 더하지 않고 몇 번째 할 일이 왜 잘못됐는지 알려 줍니다. CSV는 UTF-8이고 첫 줄에 열 이름 `id`, `title`, `done`, `created`, `due`, `tags`, `repeat`, `repeatDay`, `repeated`가 있습니다. 꼭 있어야 하는 열은 `title`뿐이고, `tags`는 `["work","home"]` 같은 JSON 목록입니다. 해 볼 만한 Story는 위의 표에 있습니다.