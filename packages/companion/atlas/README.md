# Natural Earth

旅行足跡採用 [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 公有領域圖資。來源是 [v5.1.2](https://github.com/nvkelso/natural-earth-vector/releases/tag/v5.1.2) 的 1:50m Land 與 Admin 0 Countries。保留原有海岸線及多邊形，國界僅供旅行足跡顯示。地名由介面依使用者語系顯示。

`land.json` 是總覽，`regions.json` 按兩碼國碼索引國界。座標以千分之一度的經緯度差值儲存。兩者都由根目錄執行 `node packages/companion/scripts/generate-atlas.mjs` 產生，不手改。腳本會核對來源雜湊。建置與裝置執行時不連線下載圖資。
