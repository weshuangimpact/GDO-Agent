# Third-Party Notices / 第三方元件聲明

GDO 試用版在 `vendor/` 內附帶下列第三方程式，原樣複製自各套件的 npm 發行版，未修改。這些元件依各自的授權條款提供，不適用本儲存庫的 [LICENSE.md](LICENSE.md)。

The GDO Trial ships the following third-party code in `vendor/`. The files are unmodified copies from each package's npm release. They are provided under their own license terms, not under this repository's [LICENSE.md](LICENSE.md).

| 元件 Component | 版本 Version | 授權 License | 來源 Source | 附帶檔案 Files in this repository |
|---|---|---|---|---|
| three.js | 0.170.0（`REVISION = '170'`） | MIT | https://github.com/mrdoob/three.js | `vendor/three/three.module.js`、`vendor/three/LICENSE` |
| three.js addons：OrbitControls、CSS2DRenderer、RoomEnvironment | 0.170.0（同一發行版的 `examples/jsm`） | MIT（隨 three.js） | https://github.com/mrdoob/three.js | `vendor/three/addons/controls/OrbitControls.js`、`vendor/three/addons/renderers/CSS2DRenderer.js`、`vendor/three/addons/environments/RoomEnvironment.js` |
| cannon-es | 0.20.0 | MIT | https://github.com/pmndrs/cannon-es | `vendor/cannon-es/cannon-es.js`、`vendor/cannon-es/LICENSE` |

附註 Note：`RoomEnvironment.js` 檔頭註明其場景參考 google/model-viewer 的 `EnvironmentScene.ts`；此檔隨 three.js 發行並依 three.js 的授權提供。
The header of `RoomEnvironment.js` notes that its scene is based on `EnvironmentScene.ts` from google/model-viewer. The file is distributed with three.js under the three.js license.

---

## three.js — MIT License

（全文照錄 `vendor/three/LICENSE` / verbatim copy of `vendor/three/LICENSE`）

```
The MIT License

Copyright © 2010-2024 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## cannon-es — MIT License

（全文照錄 `vendor/cannon-es/LICENSE`，僅去除原檔的 `/* */` 註解符號 / verbatim copy of `vendor/cannon-es/LICENSE` with only the `/* */` comment markers removed）

```
Copyright (c) 2015 cannon.js Authors

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy,
modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

---

## 參考概念（未複製程式碼）/ Concepts referenced (no code copied)

下列功能參考了其他專案的設計概念；程式碼為 GDO 自行撰寫，未複製這些專案的原始碼，因此不附其授權。
The features below reference design concepts from other projects. The code was written for GDO; no source code from these projects is included, so their licenses are not reproduced here.

| GDO 功能 Feature | 參考專案 Referenced project |
|---|---|
| BT 靜態預檢（`bt_check.js`）/ BT static check | AIRLab-POLIMI/BTGenBot（bt_validator） |
| Step 4 BT 結構樹 / BT tree view | BehaviorTree/Groot、splintered-reality/py_trees_js |
| 沙盒執行回放、跳到失敗事件 / Sandbox replay, jump to failure | johanubbink/klein-bt、rerun-io/rerun |
