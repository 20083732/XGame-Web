XGame Web · CD-DA

请按光盘轨号命名，例如 Track02.wav、03.m4a、04.mp3、05.ogg。第 01 轨为数据轨。
剧本使用第 02–33 轨。也可将匹配的单个 BIN 与 CUE 放在这里。分轨优先。
如需手动映射，可按下方示例编写 UTF-8 的 tracks.json。右上角音轨面板可重新扫描。

Use disc track numbers, such as Track02.wav, 03.m4a, 04.mp3 or 05.ogg. Track 01 contains data.
The scripts use tracks 02–33. A single BIN and its matching CUE also work here.
Individual audio files take priority. For explicit assignments, create a UTF-8 tracks.json
as shown below. Use the audio panel in the top right to rescan the folder.

{"2":"intro.wav","3":"theme.m4a","7":"menu.ogg"}
