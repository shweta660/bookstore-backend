$t = "$env:USERPROFILE\tools"
$env:JAVA_HOME = "$t\jdk-17.0.21.1+2"
$env:Path = "$env:JAVA_HOME\bin;$t\pgsql\bin;$env:Path"
$env:PORT = "3088"
$jar = Get-ChildItem "$PSScriptRoot\target\bookstore-*.jar" | Where-Object { $_.Name -notmatch 'original' } | Select-Object -First 1
$p = Start-Process java -ArgumentList "-jar", "`"$($jar.FullName)`"" -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput "$env:TEMP\sb.out" -RedirectStandardError "$env:TEMP\sb.err"
try {
  $b = "http://localhost:3088"
  for ($i = 0; $i -lt 40; $i++) { try { Invoke-RestMethod "$b/health" | Out-Null; break } catch { Start-Sleep 1 } }
  "health: $((Invoke-RestMethod "$b/health").status)"
  foreach ($path in "/", "/app.js", "/style.css", "/openapi.yaml") { "GET $path -> $((Invoke-WebRequest "$b$path" -UseBasicParsing).StatusCode)" }

  $email = "pg$(Get-Random)@example.com"
  $reg = Invoke-RestMethod "$b/api/auth/register" -Method Post -ContentType application/json -Body (@{email=$email;name="PG User";password="password123"}|ConvertTo-Json)
  $h = @{Authorization = "Bearer $($reg.token)"}
  "welcome points: $($reg.user.gift_points)"
  $dune = (Invoke-RestMethod "$b/api/books?q=Dune")[0]
  Invoke-RestMethod "$b/api/cart/items" -Method Post -Headers $h -ContentType application/json -Body (@{book_id=$dune.id;quantity=1}|ConvertTo-Json) | Out-Null
  $addr = Invoke-RestMethod "$b/api/addresses" -Method Post -Headers $h -ContentType application/json -Body '{"full_name":"PG","line1":"1 St","city":"Pune","postal_code":"411001","country":"IN"}'
  $pay = @{address_id=$addr.id;payment_method="credit_card";points_to_redeem=30;card=@{number="4242424242424242";exp_month=12;exp_year=2032;cvv="123"}} | ConvertTo-Json
  $o = Invoke-RestMethod "$b/api/orders" -Method Post -Headers $h -ContentType application/json -Body $pay
  "order $($o.id): total=$($o.total_cents) discount=$($o.discount_cents) paid=$($o.amount_paid_cents) status=$($o.status) last4=$($o.card_last4) cancellable=$($o.cancellable) created_at=$($o.created_at)"
  "reco: " + ((Invoke-RestMethod "$b/api/recommendations?limit=2" -Headers $h) | ForEach-Object { "$($_.title) [$($_.reason)]" }) -join "; "
  $c = Invoke-RestMethod "$b/api/orders/$($o.id)/cancel" -Method Post -Headers $h
  "cancel: $($c.status) refunded=$($c.refunded_cents)  points now=$((Invoke-RestMethod "$b/api/me" -Headers $h).gift_points)"
  try { Invoke-RestMethod "$b/api/orders/$($o.id)/status" -Method Patch -Headers $h -ContentType application/json -Body '{"status":"shipped"}' } catch { "customer status change -> HTTP $($_.Exception.Response.StatusCode.value__)" }
  try { Invoke-RestMethod "$b/nope" } catch { "unknown route -> HTTP $($_.Exception.Response.StatusCode.value__)" }
  "rows in PostgreSQL: " + (psql -U bookstore -h localhost -d bookstore -tAc "SELECT (SELECT count(*) FROM books) || ' books, ' || (SELECT count(*) FROM users) || ' users, ' || (SELECT count(*) FROM orders) || ' orders'")
  "card number stored in DB? " + ((psql -U bookstore -h localhost -d bookstore -tAc "SELECT count(*) FROM orders WHERE card_last4 LIKE '%4242424242424242%' OR shipping_address LIKE '%4242424242%'") -ne "0")
} finally {
  Stop-Process -Id $p.Id -Force
}
