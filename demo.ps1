# Demo: register -> search -> add to cart -> checkout -> admin ships order.
# Start the server first in another terminal:  npm start
$base = "http://localhost:3000"
$json = @{ "Content-Type" = "application/json" }

function Step($t) { Write-Host "`n=== $t ===" -ForegroundColor Cyan }

Step "1. Register a customer"
$email = "demo$(Get-Random)@example.com"
$reg = Invoke-RestMethod "$base/api/auth/register" -Method Post -Headers $json `
  -Body (@{ email = $email; name = "Demo User"; password = "password123" } | ConvertTo-Json)
$auth = @{ Authorization = "Bearer $($reg.token)" }
$reg.user | Format-List

Step "2. Search books (category = Technology)"
$books = Invoke-RestMethod "$base/api/books?category=Technology"
$books | Select-Object id, title, author, price_cents, stock | Format-Table

Step "3. Add 2 x first book and 1 x second book to cart"
Invoke-RestMethod "$base/api/cart/items" -Method Post -Headers ($json + $auth) `
  -Body (@{ book_id = $books[0].id; quantity = 2 } | ConvertTo-Json) | Out-Null
$cart = Invoke-RestMethod "$base/api/cart/items" -Method Post -Headers ($json + $auth) `
  -Body (@{ book_id = $books[1].id } | ConvertTo-Json)
$cart.items | Format-Table
Write-Host "Cart total (cents): $($cart.total_cents)"

Step "4. Checkout (transactional: order created, stock reduced, cart emptied)"
$order = Invoke-RestMethod "$base/api/orders" -Method Post -Headers $auth
$order | Select-Object id, status, total_cents | Format-List
$order.items | Format-Table

Step "5. Stock was reduced"
Invoke-RestMethod "$base/api/books/$($books[0].id)" | Select-Object title, stock | Format-List

Step "6. Customer cannot update order status (expect 403)"
try {
  Invoke-RestMethod "$base/api/orders/$($order.id)/status" -Method Patch -Headers ($json + $auth) `
    -Body (@{ status = "shipped" } | ConvertTo-Json)
} catch { Write-Host "Blocked: HTTP $($_.Exception.Response.StatusCode.value__)" -ForegroundColor Yellow }

Step "7. Admin marks the order as shipped"
$admin = Invoke-RestMethod "$base/api/auth/login" -Method Post -Headers $json `
  -Body (@{ email = "admin@bookstore.local"; password = "admin12345" } | ConvertTo-Json)
$adminAuth = @{ Authorization = "Bearer $($admin.token)" }
Invoke-RestMethod "$base/api/orders/$($order.id)/status" -Method Patch -Headers ($json + $adminAuth) `
  -Body (@{ status = "shipped" } | ConvertTo-Json) | Select-Object id, status | Format-List
