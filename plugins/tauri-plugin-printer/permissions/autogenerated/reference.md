## Default Permission

Allows the UsahaKu frontend to use the local printer plugin: check/request
the Android BLUETOOTH_CONNECT runtime permission, list already-paired
Bluetooth devices (no discovery/scan), send ESC/POS bytes to a paired
thermal printer over SPP, disconnect, and toggle max brightness +
keep-screen-on for the QRIS fullscreen screen.

#### This default permission set includes the following:

- `allow-check-permissions`
- `allow-request-permissions`
- `allow-bluetooth-state`
- `allow-list-paired`
- `allow-print-bytes`
- `allow-disconnect`
- `allow-set-brightness`

## Permission Table

<table>
<tr>
<th>Identifier</th>
<th>Description</th>
</tr>


<tr>
<td>

`printer:allow-bluetooth-state`

</td>
<td>

Enables the bluetooth_state command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:deny-bluetooth-state`

</td>
<td>

Denies the bluetooth_state command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:allow-check-permissions`

</td>
<td>

Enables the check_permissions command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:deny-check-permissions`

</td>
<td>

Denies the check_permissions command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:allow-disconnect`

</td>
<td>

Enables the disconnect command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:deny-disconnect`

</td>
<td>

Denies the disconnect command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:allow-list-paired`

</td>
<td>

Enables the list_paired command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:deny-list-paired`

</td>
<td>

Denies the list_paired command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:allow-print-bytes`

</td>
<td>

Enables the print_bytes command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:deny-print-bytes`

</td>
<td>

Denies the print_bytes command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:allow-request-permissions`

</td>
<td>

Enables the request_permissions command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:deny-request-permissions`

</td>
<td>

Denies the request_permissions command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:allow-set-brightness`

</td>
<td>

Enables the set_brightness command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`printer:deny-set-brightness`

</td>
<td>

Denies the set_brightness command without any pre-configured scope.

</td>
</tr>
</table>
