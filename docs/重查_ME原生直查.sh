#!/usr/bin/env bash
# 重查「ME 原生合約直接查 ME ID 的 KYC」：只讀 ME 測試網公開節點，不用任何金鑰、不送交易。
# 需要 curl、jq、base64。2026-12-04 實跑結果見 docs/數字出處.md 與交件包 05_ME使用證據。
set -u
REST=http://118.175.0.249:1317    # ME 測試網公開節點（REST）
short(){ sed -E "s/(me1[a-z0-9]{5})[a-z0-9]{20,}([a-z0-9]{4})/\1…\2/g"; }    # 位址只顯示頭尾
C=$(curl -s $REST/cosmwasm/wasm/v1/code/24/contracts | jq -r ".contracts[0]")    # code 24 的合約
curl -s $REST/cosmwasm/wasm/v1/contract/$C | jq -c ".contract_info | {code_id, admin, label}"
curl -s "$REST/cosmos/tx/v1beta1/txs?events=tx.height%3D5382988" | jq -r ".tx_responses[] | \"tx \(.txhash[0:8])…\(.txhash[-4:])  height \(.height)  code \(.code)\", .raw_log" | short
kyc(){ curl -s "$REST/cosmwasm/wasm/v1/contract/$C/smart/$(printf "{\"kyc\":{\"address\":\"%s\"}}" $1 | base64 -w0)" | jq -c ".data | {found, did, kyc_level}"; }    # 叫合約自己查 ME ID
B=$(curl -s "$REST/cosmos/tx/v1beta1/txs?events=tx.height%3D5382988" | jq -r ".tx_responses[0].tx.body.messages[0].sender")    # 被拒的簽名人
kyc $B
A=$(curl -s "$REST/metaearth/did/didInfo?did=1788228745704" | jq -r .info.address)    # ME 測試網測試帳號的 ME ID → 位址
kyc $A
curl -s -D - -o /dev/null "$REST/metaearth/did/didInfo?did=1788228745704" | grep -i block-height    # 這次讀到的 ME 區塊高度
