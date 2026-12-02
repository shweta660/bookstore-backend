# Demo: register -> browse -> basket -> address + card + gift points -> confirmation -> cancel.
# Start the server first in another terminal:  npm start
$base = "http://localhost:3000"
$json = @{ "Content-Type" = "application/json" }

function Step($t) { Write-Host "`n=== $t ===" -ForegroundColor Cyan }

Step "1. Register a customer (gets 100 welcome gift points)"
$email = "demo$(Get-Random)@example.com"
$reg = Invoke-RestMethod "$base/api/auth/register" -Method Post -Headers $json `
  -Body (@{ email = $email; name = "Demo User"; password = "password123" } | ConvertTo-Json)
$auth = @{ Authorization = "Bearer $($reg.token)" }
$reg.user | Format-List

Step "2. Browse: categories, brands, and a category search"
(Invoke-RestMethod "$base/api/categories") | Format-Table
$books = Invoke-RestMethod "$base/api/books?category=Technology"
$books | Select-Object id, title, brand, price_cents, stock, estimated_delivery | Format-Table

Step "3. Related products for the first book"
(Invoke-RestMethod "$base/api/books/$($books[0].id)/related") | Select-Object title, brand, category | Format-Table

Step "4. Add 2 x first book and 1 x second book to the basket"
Invoke-RestMethod "$base/api/cart/items" -Method Post -Headers ($json + $auth) `
  -Body (@{ book_id = $books[0].id; quantity = 2 } | ConvertTo-Json) | Out-Null
$cart = Invoke-RestMethod "$base/api/cart/items" -Method Post -Headers ($json + $auth) `
  -Body (@{ book_id = $books[1].id } | ConvertTo-Json)
$cart.items | Format-Table
Write-Host "Basket total (cents): $($cart.total_cents)"

Step "5. Save a delivery address"
$addr = Invoke-RestMethod "$base/api/addresses" -Method Post -Headers ($json + $auth) `
  -Body (@{ full_name = "Demo User"; line1 = "1 Main Street"; city = "Pune"; postal_code = "411001"; country = "IN" } | ConvertTo-Json)
$addr | Format-List

Step "6. Checkout: credit card + redeem 50 gift points (= 500 cents off)"
$pay = @{
  address_id = $addr.id; payment_method = "credit_card"; points_to_redeem = 50
  card = @{ number = "4242 4242 4242 4242"; exp_month = 12; exp_year = 2032; cvv = "123" }
} | ConvertTo-Json
$order = Invoke-RestMethod "$base/api/orders" -Method Post -Headers ($json + $auth) -Body $pay
$order | Select-Object id, status, total_cents, discount_cents, amount_paid_cents, card_last4, estimated_delivery, points_earned, cancellable | Format-List

Step "7. Declined card changes nothing (expect 402)"
Invoke-RestMethod "$base/api/cart/items" -Method Post -Headers ($json + $auth) `
  -Body (@{ book_id = $books[1].id } | ConvertTo-Json) | Out-Null
$bad = @{
  address_id = $addr.id; payment_method = "credit_card"
  card = @{ number = "4000 0000 0000 0002"; exp_month = 12; exp_year = 2032; cvv = "123" }
} | ConvertTo-Json
try { Invoke-RestMethod "$base/api/orders" -Method Post -Headers ($json + $auth) -Body $bad }
catch { Write-Host "Declined: HTTP $($_.Exception.Response.StatusCode.value__)" -ForegroundColor Yellow }

Step "8. Order history, Buy Again and recommendations"
(Invoke-RestMethod "$base/api/orders/buy-again" -Headers $auth) | Select-Object title, times_bought, in_stock | Format-Table
(Invoke-RestMethod "$base/api/recommendations?limit=3" -Headers $auth) | Select-Object title, reason | Format-Table

Step "9. Cancel the order within the 48-hour window (stock and points restored)"
$c = Invoke-RestMethod "$base/api/orders/$($order.id)/cancel" -Method Post -Headers $auth
$c | Select-Object id, status, refunded_cents | Format-List
Write-Host "Gift points now: $((Invoke-RestMethod "$base/api/me" -Headers $auth).gift_points)"

Step "10. Customer cannot update order status (expect 403)"
try {
  Invoke-RestMethod "$base/api/orders/$($order.id)/status" -Method Patch -Headers ($json + $auth) `
    -Body (@{ status = "shipped" } | ConvertTo-Json)
} catch { Write-Host "Blocked: HTTP $($_.Exception.Response.StatusCode.value__)" -ForegroundColor Yellow }

Write-Host "`nOpen $base in a browser for the storefront, and $base/openapi.yaml for the API spec." -ForegroundColor Green
