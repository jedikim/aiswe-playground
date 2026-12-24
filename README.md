# aiswe-playground

A small to-do app where teams of [aiSWE.org](https://github.com/jedikim/aiswe) practise: they take a story, change this code, open a pull request, wait for the checks and merge. Nothing here is a product, and `main` may change at any time.

```bash
npm start        # http://localhost:3000, or the port in PORT
npm test
```

It needs Node.js 22.13 or newer and nothing else. The list is kept in `data/items.db`, or in the file named by `DATA_FILE`. An old `data/items.json` is taken over the first time the app starts, and stays as it is.

With `PASSWORD` set, the list can only be seen and changed after entering that password, and five wrong ones in a row mean waiting a minute. Without it, or when it is empty, anybody can use the list.

A deleted item stays in the trash for 30 days and can be restored until then. After that it is gone for good.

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

`npm start`로 켜고 `npm test`로 시험합니다. Node.js 22.13 이상만 있으면 됩니다. 옛 `data/items.json`이 있으면 처음 켤 때 그 할 일을 옮겨 오고, 파일은 그대로 둡니다. 환경 변수 `PASSWORD`를 정해 두면 그 비밀번호를 넣어야 목록을 보고 고칠 수 있고, 정하지 않으면 누구나 씁니다. 지운 할 일은 휴지통에 30일 동안 있다가 완전히 없어지고, 그동안에는 되살릴 수 있습니다. 해 볼 만한 Story는 위의 표에 있습니다.
