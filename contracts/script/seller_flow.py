from reserve_ops import WEI, ForkError, cast


def pool_key(reserve, receipt):
    first, second = sorted((receipt, reserve.weth), key=lambda address: int(address, 16))
    return f"({first},{second},0,1,{reserve.hook})", first.lower() == receipt.lower()


def quote(reserve, receipt, units):
    key, zero_for_one = pool_key(reserve, receipt)
    result = reserve.read(
        reserve.manifest["contracts"]["quoter"],
        "quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes))(uint256,uint256)",
        f"({key},{str(zero_for_one).lower()},{units},0x)", actor=reserve.seller,
    )
    return int(result[0])


def sell(reserve, receipt, units):
    receipt = reserve.registered(receipt)
    request_id = reserve.read(receipt, "requestId()(uint256)")
    supply = int(reserve.read(receipt, "totalSupply()(uint256)"))
    if supply == 0:
        reserve.send(reserve.seller, reserve.queue, "approve(address,uint256)", receipt, request_id)
        reserve.send(reserve.seller, receipt, "wrap()")
    permit2 = reserve.manifest["contracts"]["permit2"]
    router = reserve.manifest["contracts"]["router"]
    if int(reserve.read(receipt, "allowance(address,address)(uint256)", reserve.seller, permit2)) < units:
        reserve.send(reserve.seller, receipt, "approve(address,uint256)", permit2, units)
    until = int(reserve.bid_state(receipt)["until"])
    reserve.send(reserve.seller, permit2, "approve(address,address,uint160,uint48)",
                 receipt, router, units, until)
    quoted = quote(reserve, receipt, units)
    key, zero_for_one = pool_key(reserve, receipt)
    swap = cast(
        "abi-encode", "swap(((address,address,uint24,int24,address),bool,uint128,uint128,bytes))",
        f"({key},{str(zero_for_one).lower()},{units},{quoted},0x)",
    )
    settle = cast("abi-encode", "settle(address,uint256)", receipt, str(units))
    take = cast("abi-encode", "take(address,uint256)", reserve.weth, str(quoted))
    payload = cast("abi-encode", "payload(bytes,bytes[])", "0x060c0f", f"[{swap},{settle},{take}]")
    balance = int(reserve.read(reserve.weth, "balanceOf(address)(uint256)", reserve.seller))
    before = reserve.state(receipt)
    reserve.send(reserve.seller, router, "execute(bytes,bytes[],uint256)", "0x10", f"[{payload}]", until - 1)
    actual = int(reserve.read(reserve.weth, "balanceOf(address)(uint256)", reserve.seller)) - balance
    after = reserve.state(receipt)
    if actual != quoted or int(before["cash"]) - int(after["cash"]) != actual:
        raise ForkError("Router result does not match the quote or reserve cash")
    if int(after["acquiredUnits"]) - int(before["acquiredUnits"]) != units:
        raise ForkError("Router input did not become reserve inventory")
    return {"quoteWei": str(quoted), "actualWei": str(actual),
            "retainedUnits": reserve.read(receipt, "balanceOf(address)(uint256)", reserve.seller),
            "reserve": after}
